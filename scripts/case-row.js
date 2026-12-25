// One row of the `cases` table. Shared by the seeder and the evals' local database.
import { documentsHash } from '../lib/facts.js';

export function caseRow(c, extracted) {
  if (extracted?.hash !== documentsHash(c)) throw new Error(`${c.case_id}: document facts are missing or out of date. Run: node scripts/extract-facts.js`);
  return {
    case_id: c.case_id, client_name: c.client_name, accident_date: c.accident_date,
    accident_type: c.accident_type, injury_description: c.injury_description,
    treating_doctor: c.treating_doctor, medical_facility: c.medical_facility,
    surgery_status: c.surgery_status, law_firm: c.law_firm, funding_amount: c.funding_amount,
    funding_status: c.funding_status, case_status: c.case_status,
    doc_facts: { ...extracted.facts, doc_types: c.documents.map((d) => d.doc_type) },
  };
}
