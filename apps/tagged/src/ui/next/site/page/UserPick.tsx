import type { SiteTools } from '../rule';

/** The test user a saved path opens as. */
export const UserPick: SiteTools['UserPick'] = ({ users, value, onChange }) => (
  <label>
    Test user to switch to when it opens
    <select
      className="sel"
      data-part="select"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">None</option>
      {users.map((u) => (
        <option key={u.id} value={u.id}>
          {u.name}
        </option>
      ))}
    </select>
  </label>
);
