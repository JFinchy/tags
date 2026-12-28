/** The parts of the Site tab the dialog over a website may never load (see settings/page). */
import type { SiteTools } from '../rule';
import { AddressTools } from './AddressTools';
import { ClearSite } from './ClearSite';
import { Stored } from './Stored';
import { UserPick } from './UserPick';
import { Users } from './Users';

export const siteTools: SiteTools = { AddressTools, ClearSite, Stored, UserPick, Users };
