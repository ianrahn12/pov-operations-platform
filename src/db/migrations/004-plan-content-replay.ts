export const migration004 = `
  DROP INDEX plan_application_revision;
  CREATE UNIQUE INDEX plan_application_content ON plan_applications
    (pov_id, external_id, json_array(revision, scope, criteria_json));
`;
