// Asks whether new cues replace the existing ones or are added to them.
import { useTranslation } from 'react-i18next'
import { Button, Modal } from '@renderer/ui'

export type CueMergeMode = 'replace' | 'append'

export function ReplaceDialog({ count, onChoose, onCancel }: {
  /** existing cue count; the dialog is open while it is not null */
  count: number | null
  onChoose: (mode: CueMergeMode) => void
  onCancel: () => void
}): React.JSX.Element | null {
  const { t } = useTranslation('vsubs')
  return (
    <Modal
      open={count !== null} onClose={onCancel} title={t('subs.replaceTitle')}
      footer={
        <>
          <Button variant="secondary" onClick={onCancel}>{t('subs.cancel')}</Button>
          <Button variant="secondary" onClick={() => onChoose('append')}>{t('subs.append')}</Button>
          <Button onClick={() => onChoose('replace')} data-autofocus>{t('subs.replace')}</Button>
        </>
      }
    >
      <p>{t('subs.replaceMessage', { count: count ?? 0 })}</p>
    </Modal>
  )
}
