-- The tests' process where the webbed extension cannot be downloaded. Nothing can stand in for it: the SQL loads, and finds nothing in a
-- page of Apartment List, FSBO.com, Xome or Coldwell Banker. A test that reads one is left out.
.bail on
CREATE MACRO html_extract_text(html, xpath) AS []::VARCHAR[];
CREATE MACRO xml_extract_elements(html, xpath) AS []::VARCHAR[];
CREATE MACRO parse_html(html) AS html;
CREATE MACRO read_xml(files, record_element := NULL, columns := NULL, maximum_file_size := NULL) AS TABLE SELECT NULL::VARCHAR AS loc, NULL::VARCHAR AS lastmod
  WHERE false;
-- netquack's parse_uri, as far as the sites' adapters use it: the path of a web address
CREATE MACRO parse_uri(address) AS {'path': regexp_extract(address, '^[a-z]+://[^/?#]+([^?#]*)', 1)};
.read plugin/test/serve.sql
