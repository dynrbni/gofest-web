import { CalendarDays } from 'lucide-react';
import { Outlet } from 'react-router-dom';
import { WorkspaceLayout, type WorkspaceNavItem } from '@/components/layout/workspace-layout';

const staffNav: WorkspaceNavItem[] = [
  { to: '/staff/events', label: 'Event check-in', icon: CalendarDays },
];

export function StaffLayout() {
  return (
    <WorkspaceLayout variant="staff" workspace="Staf Check-in" title="Staf Check-in" nav={staffNav}>
      <Outlet />
    </WorkspaceLayout>
  );
}
