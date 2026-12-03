-- B89: geen schouw meer. De adviseur van de verkooppartner schouwt bij de offerte; Gecko plant direct de installatie.
-- Zet elke klantreis met schouwstatussen om naar: order → (financiering) → installatie ingepland (aanbetaling open)
-- → aanbetaling ontvangen → oplevering → eindfactuur. Projecten in een schouwstatus gaan naar "Installatie in te plannen".
DO $$
DECLARE
  j RECORD;
  st RECORD;
  plan_id uuid;
  ingepland_id uuid;
  ingepland_sort int;
  cancel_id uuid;
BEGIN
  FOR j IN
    SELECT DISTINCT product_group_id, sales_channel_id FROM journey_statuses WHERE key = 'schouw_inplannen'
  LOOP
    SELECT id INTO plan_id FROM journey_statuses
      WHERE product_group_id = j.product_group_id AND sales_channel_id IS NOT DISTINCT FROM j.sales_channel_id AND key = 'installatie_inplannen';
    SELECT id, sort_order INTO ingepland_id, ingepland_sort FROM journey_statuses
      WHERE product_group_id = j.product_group_id AND sales_channel_id IS NOT DISTINCT FROM j.sales_channel_id AND key = 'installatie_ingepland';
    SELECT id INTO cancel_id FROM journey_statuses
      WHERE product_group_id = j.product_group_id AND sales_channel_id IS NOT DISTINCT FROM j.sales_channel_id AND key = 'geannuleerd';
    IF plan_id IS NULL OR ingepland_id IS NULL THEN
      CONTINUE;
    END IF;

    -- Statussen aanpassen
    UPDATE journey_statuses SET name = 'Installatie ingepland — aanbetaling open', invoice_trigger = 'deposit', auto_on_events = ARRAY['installation.scheduled']
      WHERE id = ingepland_id;
    UPDATE journey_statuses SET auto_on_events = '{}' WHERE id = plan_id;
    UPDATE journey_statuses SET name = 'Installatie ingepland — aanbetaling ontvangen', phase = 'Installatie', sort_order = ingepland_sort + 5, auto_on_events = ARRAY['deposit.paid']
      WHERE product_group_id = j.product_group_id AND sales_channel_id IS NOT DISTINCT FROM j.sales_channel_id AND key = 'aanbetaling_ontvangen';

    -- Projecten en historie in schouwstatussen naar "Installatie in te plannen"
    FOR st IN
      SELECT id, name FROM journey_statuses
      WHERE product_group_id = j.product_group_id AND sales_channel_id IS NOT DISTINCT FROM j.sales_channel_id
        AND key IN ('schouw_inplannen', 'schouw_ingepland', 'schouw_uitgevoerd', 'meerwerk_akkoord')
    LOOP
      UPDATE projects SET status_id = plan_id WHERE status_id = st.id;
      UPDATE project_status_history SET to_status_id = plan_id, note = concat_ws(' · ', 'Was: ' || st.name, note) WHERE to_status_id = st.id;
      UPDATE project_status_history SET from_status_id = plan_id WHERE from_status_id = st.id;
      DELETE FROM journey_statuses WHERE id = st.id; -- overgangen en berichten gaan mee (cascade)
    END LOOP;

    -- Overgangen opnieuw voor het begin van de reis
    DELETE FROM journey_transitions WHERE from_status_id IN (
      SELECT id FROM journey_statuses WHERE product_group_id = j.product_group_id AND sales_channel_id IS NOT DISTINCT FROM j.sales_channel_id
        AND key IN ('order_getekend', 'wacht_financiering', 'installatie_inplannen', 'installatie_ingepland', 'aanbetaling_ontvangen'));
    INSERT INTO journey_transitions (from_status_id, to_status_id)
    SELECT f.id, t.id
    FROM (VALUES
      ('order_getekend', 'wacht_financiering'), ('order_getekend', 'installatie_inplannen'), ('order_getekend', 'installatie_ingepland'),
      ('wacht_financiering', 'installatie_inplannen'), ('wacht_financiering', 'installatie_ingepland'),
      ('installatie_inplannen', 'installatie_ingepland'),
      ('installatie_ingepland', 'aanbetaling_ontvangen'), ('installatie_ingepland', 'oplevering_controle'), ('installatie_ingepland', 'installatie_inplannen'),
      ('aanbetaling_ontvangen', 'oplevering_controle'), ('aanbetaling_ontvangen', 'installatie_inplannen'),
      ('order_getekend', 'geannuleerd'), ('wacht_financiering', 'geannuleerd'), ('installatie_inplannen', 'geannuleerd'),
      ('installatie_ingepland', 'geannuleerd'), ('aanbetaling_ontvangen', 'geannuleerd')
    ) AS v(fk, tk)
    JOIN journey_statuses f ON f.key = v.fk AND f.product_group_id = j.product_group_id AND f.sales_channel_id IS NOT DISTINCT FROM j.sales_channel_id
    JOIN journey_statuses t ON t.key = v.tk AND t.product_group_id = j.product_group_id AND t.sales_channel_id IS NOT DISTINCT FROM j.sales_channel_id
    ON CONFLICT DO NOTHING;
  END LOOP;

  -- Klantberichten die nog over de schouw gaan
  UPDATE message_templates m SET subject = 'Wij wachten op uw financiering',
    body = E'Beste {naam},\n\nWij hebben uw opdracht voor een {productgroep} ontvangen. Zodra uw financiering rond is, plannen wij de installatie in.\n\nUw projectnummer is {projectnummer}.'
    FROM journey_statuses s WHERE m.journey_status_id = s.id AND s.key = 'wacht_financiering' AND m.body ILIKE '%schouw%';
  UPDATE message_templates m SET subject = 'Uw aanbetaling is ontvangen',
    body = E'Beste {naam},\n\nWij hebben uw aanbetaling ontvangen, dank u wel. De installatie gaat door zoals gepland.'
    FROM journey_statuses s WHERE m.journey_status_id = s.id AND s.key = 'aanbetaling_ontvangen' AND m.body ILIKE '%schouw%';
  UPDATE message_templates m SET subject = 'We plannen uw installatie in',
    body = E'Beste {naam},\n\nWij plannen de installatie van uw {productgroep} in. U ontvangt hierover binnenkort een e-mail met de datum.'
    FROM journey_statuses s WHERE m.journey_status_id = s.id AND s.key = 'installatie_inplannen' AND m.body ILIKE '%schouw%';
END $$;
