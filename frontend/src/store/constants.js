export const STATUSES = ['Pending', 'In Review', 'Resolved'];
export const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
export const CATEGORIES = [
  'Safety Hazard',
  'Harassment',
  'Theft',
  'Facility Issue',
  'Medical Emergency',
  'Security Concern',
  'Academic Misconduct',
  'Other',
];
/** Which department receives each category. Mirrors CATEGORY_DEPARTMENT in backend/utils/constants.js. */
export const CATEGORY_DEPARTMENT = {
  'Safety Hazard': 'Facilities & Maintenance',
  Harassment: 'Student Affairs',
  Theft: 'Campus Security',
  'Facility Issue': 'Facilities & Maintenance',
  'Medical Emergency': 'Health & Wellness',
  'Security Concern': 'Campus Security',
  'Academic Misconduct': 'Academic Affairs',
  Other: 'Student Affairs',
};
export const departmentFor = (category) => CATEGORY_DEPARTMENT[category] ?? 'Student Affairs';
/** Departments an administrator can route a reported task to, and assign a new user to. */
export const DEPARTMENTS = [
  'Campus Security',
  'Facilities & Maintenance',
  'Student Affairs',
  'Health & Wellness',
  'Academic Affairs',
];
