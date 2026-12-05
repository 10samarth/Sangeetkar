import { useEffect, useId, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { ErrorNotice, errorText } from './shared'
import { Button } from './ui/button'

export function DeleteDialog({ heading, description, label, onDelete, onClose }: {
  heading: string
  description: string
  label: string
  onDelete: () => Promise<void>
  onClose: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  const descriptionId = useId()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function confirm() {
    setError('')
    setBusy(true)
    try {
      await onDelete()
      onClose()
    } catch (error) {
      setError(errorText(error))
      setBusy(false)
    }
  }

  return <dialog ref={dialog} className="card delete-dialog" aria-labelledby={headingId} aria-describedby={descriptionId} onCancel={event => {
    event.preventDefault()
    if (!busy) onClose()
  }}>
    <h2 id={headingId}>{heading}</h2>
    <p id={descriptionId}>{description}</p>
    {error && <ErrorNotice message={error} />}
    <div className="delete-dialog-actions">
      <Button autoFocus onClick={onClose} disabled={busy}>Cancel</Button>
      <Button variant="danger" onClick={() => void confirm()} disabled={busy}><Trash2 size={15} /> {busy ? 'Deleting…' : label}</Button>
    </div>
  </dialog>
}
