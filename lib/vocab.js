// Shared vocabulary: the generator draws values from these lists, and the
// query_cases tool exposes them as fixed enums so filters can only take
// values that exist in the data.

export const ACCIDENT_TYPES = [
  'car accident', 'slip and fall', 'workplace injury', 'pedestrian',
  'truck accident', 'motorcycle', 'medical malpractice', 'dog bite',
  'premises liability',
];

export const LAW_FIRMS = [
  'Henderson & Associates', 'Morgan Legal Group', 'Carter & Phillips LLP',
  'Blackwell Law Firm', 'Rivera & Partners', 'Summit Legal Services',
  'Garrison & Cole', 'Whitfield Injury Law',
  // added when the library grew from 30 to 300 cases
  'Aldridge & Finch', 'Beacon Trial Lawyers', 'Castellan Law Office', 'Dunmore & Reyes',
  'Everhart Legal', 'Foxworth & Lane', 'Granite State Injury Group', 'Hollis & Trent LLP',
];

export const DOCTORS = [
  'Dr. Raymond Chen', 'Dr. Alicia Fernandez', 'Dr. Marcus Webb',
  'Dr. Priya Sharma', 'Dr. Jonathan Blake', 'Dr. Catherine Okafor',
  'Dr. Steven Reeves', 'Dr. Elena Vasquez', 'Dr. Howard Kim',
  'Dr. Natalie Cross',
  'Dr. Amara Nwosu', 'Dr. Benjamin Hale', 'Dr. Chloe Lindgren', 'Dr. Dmitri Volkov',
  'Dr. Esther Goldman', 'Dr. Felix Marchetti', 'Dr. Grace Yamada', 'Dr. Hassan Rahimi',
  'Dr. Ingrid Solberg', 'Dr. Julian Prescott',
];

export const FACILITIES = [
  "St. Mary's Medical Center", 'Riverside General Hospital',
  'Metro Orthopedic Institute', 'Lakewood Regional Medical Center',
  'Pinnacle Spine & Joint Clinic', 'Valley Trauma Center',
  'Northside Community Hospital', 'Pacific Coast Medical Group',
  'Harborview Medical Center', 'Suncoast Rehabilitation Center',
  'Cedar Ridge Hospital', 'Eastgate Surgical Center', 'Fairmont Orthopedic Clinic',
  'Granville Memorial Hospital', 'Juniper Pain & Spine Center', 'Kingsport General Hospital',
];

export const SURGERY_STATUSES = ['scheduled', 'completed', 'not required'];
export const FUNDING_STATUSES = ['approved', 'pending', 'disbursed'];
export const CASE_STATUSES = ['active', 'settled', 'in litigation'];

export const DOC_TYPE_LABELS = {
  incident: 'Incident report',
  treatment: 'Treatment notes',
  legal_funding: 'Legal & funding memo',
  follow_up: 'Follow-up visit note',
  prognosis: 'Medical prognosis',
};
