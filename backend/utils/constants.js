// Values mirror frontend/src/store/constants.js. Edit here if the SRS changes them.
const ROLES = ['student', 'staff', 'administrator'];
const STATUSES = ['Pending', 'In Review', 'Resolved'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
const CATEGORIES = [
  'Safety Hazard',
  'Harassment',
  'Theft',
  'Facility Issue',
  'Medical Emergency',
  'Security Concern',
  'Academic Misconduct',
  'Other',
];

// Departments a staff member can belong to. Mirrors frontend/src/store/constants.js.
const DEPARTMENTS = [
  'Campus Security',
  'Facilities & Maintenance',
  'Student Affairs',
  'Health & Wellness',
  'Academic Affairs',
];

// Routing table: which department handles each incident category. New reports go to a staff member of this department.
const CATEGORY_DEPARTMENT = {
  'Safety Hazard': 'Facilities & Maintenance',
  Harassment: 'Student Affairs',
  Theft: 'Campus Security',
  'Facility Issue': 'Facilities & Maintenance',
  'Medical Emergency': 'Health & Wellness',
  'Security Concern': 'Campus Security',
  'Academic Misconduct': 'Academic Affairs',
  Other: 'Student Affairs',
};

const departmentFor = (category) => CATEGORY_DEPARTMENT[category] || 'Student Affairs';
const categoriesFor = (department) => CATEGORIES.filter((c) => departmentFor(c) === department);
/** Returns the listed department matching `value` (ignoring case and spaces), or null. */
const canonicalDepartment = (value) => {
  const v = String(value ?? '').trim().toLowerCase();
  return DEPARTMENTS.find((d) => d.toLowerCase() === v) || null;
};

const RESPONSE_TYPES = ['staff_response', 'admin_remark', 'resolution'];
const RESOURCE_KINDS = ['policy', 'helpline', 'tip'];

module.exports = {
  ROLES,
  STATUSES,
  PRIORITIES,
  CATEGORIES,
  DEPARTMENTS,
  CATEGORY_DEPARTMENT,
  departmentFor,
  categoriesFor,
  canonicalDepartment,
  RESPONSE_TYPES,
  RESOURCE_KINDS,
};
