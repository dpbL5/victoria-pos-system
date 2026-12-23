import { requirePageAccess } from '@/lib/shared/page-access'
import { LockerScreen } from '@/features/lockers/locker-screen'

export default async function LockersPage() {
  await requirePageAccess('lockers')

  return <LockerScreen />
}
