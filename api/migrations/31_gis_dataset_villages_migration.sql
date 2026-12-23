-- gis.dataset_villages: the villages a GIS file lies in.
BEGIN;

CREATE TABLE gis.dataset_villages (
    dataset_id bigint NOT NULL,
    village_id bigint NOT NULL
);

ALTER TABLE ONLY gis.dataset_villages
    ADD CONSTRAINT dataset_villages_pkey PRIMARY KEY (dataset_id, village_id);

CREATE INDEX ix_dataset_villages_village ON gis.dataset_villages USING btree (village_id);

GRANT SELECT,INSERT,DELETE ON TABLE gis.dataset_villages TO portal_app;

ALTER TABLE ONLY gis.dataset_villages
    ADD CONSTRAINT dataset_villages_dataset_id_fkey FOREIGN KEY (dataset_id) REFERENCES gis.datasets(dataset_id);

ALTER TABLE ONLY gis.dataset_villages
    ADD CONSTRAINT dataset_villages_village_id_fkey FOREIGN KEY (village_id) REFERENCES gis.villages(village_id);

CREATE TRIGGER trg_audit AFTER INSERT OR DELETE OR UPDATE ON gis.dataset_villages FOR EACH ROW EXECUTE FUNCTION audit.row_change('dataset_id,village_id', '');

COMMIT;
