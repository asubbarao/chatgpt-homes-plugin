-- What the static layer's scripts need. They are run by hand, once per release of the source data, never by the plugin.
INSTALL spatial; LOAD spatial;
INSTALL httpfs;  LOAD httpfs;
CREATE OR REPLACE TEMPORARY SECRET overture (TYPE s3, PROVIDER config, REGION 'us-west-2');  -- open data, no key
SET preserve_insertion_order = false;
