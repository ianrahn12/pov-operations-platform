export const migration005 = `
  DROP INDEX plan_application_content;
  CREATE INDEX plan_application_history ON plan_applications(pov_id);
`;
