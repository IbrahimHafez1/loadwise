import bcrypt from 'bcrypt';

export function prepareWorkshopSalt() {
  return bcrypt.genSalt(12);
}
