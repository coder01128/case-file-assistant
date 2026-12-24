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
];

export const DOCTORS = [
  'Dr. Raymond Chen', 'Dr. Alicia Fernandez', 'Dr. Marcus Webb',
  'Dr. Priya Sharma', 'Dr. Jonathan Blake', 'Dr. Catherine Okafor',
  'Dr. Steven Reeves', 'Dr. Elena Vasquez', 'Dr. Howard Kim',
  'Dr. Natalie Cross',
];

export const FACILITIES = [
  "St. Mary's Medical Center", 'Riverside General Hospital',
  'Metro Orthopedic Institute', 'Lakewood Regional Medical Center',
  'Pinnacle Spine & Joint Clinic', 'Valley Trauma Center',
  'Northside Community Hospital', 'Pacific Coast Medical Group',
  'Harborview Medical Center', 'Suncoast Rehabilitation Center',
];

export const SURGERY_STATUSES = ['scheduled', 'completed', 'not required'];
export const FUNDING_STATUSES = ['approved', 'pending', 'disbursed'];
export const CASE_STATUSES = ['active', 'settled', 'in litigation'];

export const DOC_TYPE_LABELS = {
  incident: 'Incident report',
  treatment: 'Treatment notes',
  legal_funding: 'Legal & funding memo',
  prognosis: 'Medical prognosis',
};
