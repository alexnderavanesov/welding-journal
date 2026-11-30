import { useMemo } from 'react'
import type { WelderStampsRegistryProps } from '@/components/welder-stamps-registry'
import { useStableEventCallback } from '@/lib/use-stable-event-callback'

type RegistryInputs = Omit<WelderStampsRegistryProps, 'records'> & {
  activeRecords: WelderStampsRegistryProps['records']
  archivedRecords: WelderStampsRegistryProps['records']
}

export function useWelderStampsRegistryProps({
  activeRecords, archivedRecords, suspensionEditorOpenSignal = 0, ...props
}: RegistryInputs): WelderStampsRegistryProps {
  const records = useMemo(() => [...activeRecords, ...archivedRecords], [activeRecords, archivedRecords])
  // Row menus keep their identity across navigation and execute the current permission checks.
  const onArchive = useStableEventCallback(props.onArchive)
  const onRestore = useStableEventCallback(props.onRestore)
  const onArchivePermit = useStableEventCallback(props.onArchivePermit)
  const onRestorePermit = useStableEventCallback(props.onRestorePermit)
  const onDelete = useStableEventCallback(props.onDelete)
  return { ...props, records, suspensionEditorOpenSignal, onArchive, onRestore, onArchivePermit, onRestorePermit, onDelete }
}
