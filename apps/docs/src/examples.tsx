import { useState } from 'react'
import {
  Accordion, AddIcon, AlertDialog, Badge, Button, Card, Checkbox, CheckIcon, ChevronDownIcon, ChevronEndIcon,
  CloseIcon, Combobox, ContextMenu, Dialog, DropdownMenu, EmptyState, Field, FileIcon, HeartIcon, IconButton,
  InfoIcon, Input, MenuIcon, NumberIcon, Popover, RadioGroup, SearchIcon, Select, Skeleton, Slider, SliderThumb,
  StarIcon, Switch, Table, Tabs, Textarea, TextIcon, Toast, Tooltip, TrashIcon, WarningIcon,
} from '@wrongform/ui'
import type { TableColumn } from '@wrongform/ui'
import styles from './gallery.module.css'

const teams = [
  { value: 'product', label: 'Ürün' }, { value: 'finance', label: 'Finans' }, { value: 'operations', label: 'Operasyon' },
]

export function FormExample() {
  const [threshold, setThreshold] = useState([40])
  return (
    <Card className={styles.example}>
      <h3>Çalışma alanı ayarları</h3>
      <div className={styles.formGrid}>
        <Field label="Çalışma alanı adı" required>{field => <Input {...field} defaultValue="Operasyon" />}</Field>
        <Field label="Varsayılan ekip" required>
          {field => <Select triggerProps={field} options={teams} defaultValue="operations" />}
        </Field>
        <Field label="İnceleyen ekip" description="Ekip adını yazarak seçenekleri filtreleyin.">
          {field => <Combobox {...field} listLabel="Ekipler" emptyMessage="Ekip bulunamadı" options={teams} locale="tr" />}
        </Field>
        <Field label="İşlem notu">{field => <Textarea {...field} placeholder="İnceleme talimatı" rows={2} />}</Field>
        <div className={styles.stack}>
          <span id="review-mode">İnceleme biçimi</span>
          <RadioGroup
            aria-labelledby="review-mode" defaultValue="shared" orientation="horizontal"
            options={[{ value: 'shared', label: 'Ortak' }, { value: 'assigned', label: 'Atanmış' }]}
          />
        </div>
        <div className={styles.stack}>
          <span>Bildirim eşiği · %{threshold[0]}</span>
          <Slider value={threshold} onValueChange={setThreshold} step={5}><SliderThumb label="Bildirim eşiği" /></Slider>
        </div>
        <Field label="Haftalık özet" className={styles.toggle}>{field => <Checkbox {...field} defaultChecked />}</Field>
        <Field label="Hatırlatıcı" className={styles.toggle}>{field => <Switch {...field} />}</Field>
      </div>
    </Card>
  )
}

export function OverlayExamples() {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState('Bütçe talebi')
  const [draft, setDraft] = useState(title)
  const [removed, setRemoved] = useState(false)
  return (
    <div className={styles.pair}>
      <Card className={styles.example}>
        <h3>Dialog ve AlertDialog</h3>
        <p>{title}</p>
        <div className={styles.actions}>
          <Dialog.Root open={editing} onOpenChange={setEditing}>
            <Dialog.Trigger asChild><Button onClick={() => setDraft(title)}>Başlığı düzenle</Button></Dialog.Trigger>
            <Dialog.Content>
              <Dialog.Title>Form başlığı</Dialog.Title>
              <Dialog.Description>Örnekte görünen başlığı değiştirin.</Dialog.Description>
              <form className={styles.stack} onSubmit={event => {
                event.preventDefault()
                if (!draft.trim()) return
                setTitle(draft.trim())
                setEditing(false)
              }}>
                <Field label="Başlık" required>{field => <Input {...field} value={draft} onChange={event => setDraft(event.currentTarget.value)} />}</Field>
                <div className={styles.actions}>
                  <Dialog.Close asChild><Button variant="secondary">Vazgeç</Button></Dialog.Close>
                  <Button type="submit">Kaydet</Button>
                </div>
              </form>
            </Dialog.Content>
          </Dialog.Root>
          {removed
            ? <Button variant="secondary" onClick={() => setRemoved(false)}>Taslağı geri ekle</Button>
            : <AlertDialog.Root>
                <AlertDialog.Trigger asChild><Button variant="secondary">Taslağı kaldır</Button></AlertDialog.Trigger>
                <AlertDialog.Content>
                  <AlertDialog.Title>Taslak kaldırılsın mı?</AlertDialog.Title>
                  <AlertDialog.Description>Bu işlem galeri örneğindeki taslağı kaldırır.</AlertDialog.Description>
                  <div className={styles.actions}>
                    <AlertDialog.Cancel asChild><Button variant="secondary">Vazgeç</Button></AlertDialog.Cancel>
                    <AlertDialog.Action asChild><Button variant="danger" onClick={() => setRemoved(true)}>Kaldır</Button></AlertDialog.Action>
                  </div>
                </AlertDialog.Content>
              </AlertDialog.Root>}
        </div>
      </Card>
      <Card className={styles.example}>
        <h3>Popover ve Tooltip</h3>
        <div className={styles.actions}>
          <Popover.Root>
            <Popover.Trigger asChild><Button variant="secondary">Görünüm ayarları</Button></Popover.Trigger>
            <Popover.Content aria-label="Görünüm ayarları">
              <Field label="Arşivleri göster" className={styles.toggle}>{field => <Switch {...field} />}</Field>
            </Popover.Content>
          </Popover.Root>
          <Tooltip.Provider delayDuration={120}>
            <Tooltip.Root>
              <Tooltip.Trigger asChild><IconButton variant="secondary" label="Görünüm yardımı"><InfoIcon /></IconButton></Tooltip.Trigger>
              <Tooltip.Content>Ayarlar yalnız açık olan görünümü etkiler.</Tooltip.Content>
            </Tooltip.Root>
          </Tooltip.Provider>
        </div>
      </Card>
    </div>
  )
}

export function NavigationExamples() {
  const [action, setAction] = useState('')
  return (
    <div className={styles.pair}>
      <Card className={styles.example}>
        <h3>DropdownMenu ve ContextMenu</h3>
        <div className={styles.actions}>
          <DropdownMenu.Root>
            <DropdownMenu.Trigger asChild><Button>Eylemler</Button></DropdownMenu.Trigger>
            <DropdownMenu.Content>
              <DropdownMenu.Item onSelect={() => setAction('Form çoğaltıldı.')}>Çoğalt</DropdownMenu.Item>
              <DropdownMenu.Item onSelect={() => setAction('Form arşive taşındı.')}>Arşivle</DropdownMenu.Item>
            </DropdownMenu.Content>
          </DropdownMenu.Root>
          <ContextMenu.Root>
            <ContextMenu.Trigger asChild><Button variant="secondary">Form belgesi</Button></ContextMenu.Trigger>
            <ContextMenu.Content aria-label="Belge eylemleri">
              <ContextMenu.Item onSelect={() => setAction('Bağlantı seçildi.')}>Bağlantı</ContextMenu.Item>
              <ContextMenu.Item disabled>Sil</ContextMenu.Item>
            </ContextMenu.Content>
          </ContextMenu.Root>
        </div>
        <p>Belge menüsünü sağ tıklama veya Shift+F10 ile açın.</p>
        {action && <span role="status">{action}</span>}
      </Card>
      <Card className={styles.example}>
        <h3>Tabs ve Accordion</h3>
        <Tabs.Root defaultValue="summary">
          <Tabs.List aria-label="Form görünümleri">
            <Tabs.Trigger value="summary">Özet</Tabs.Trigger>
            <Tabs.Trigger value="history">Geçmiş</Tabs.Trigger>
          </Tabs.List>
          <Tabs.Content value="summary">Form güncel ve yayımlanmış.</Tabs.Content>
          <Tabs.Content value="history">Henüz bir sürüm kaydı yok.</Tabs.Content>
        </Tabs.Root>
        <Accordion.Root type="single" collapsible>
          <Accordion.Item value="visibility">
            <Accordion.Header asChild><h4><Accordion.Trigger>Erişim</Accordion.Trigger></h4></Accordion.Header>
            <Accordion.Content>Form, çalışma alanı üyelerine açık.</Accordion.Content>
          </Accordion.Item>
        </Accordion.Root>
      </Card>
    </div>
  )
}

const sampleRows = Array.from({ length: 10_000 }, (_, index) => ({ id: index + 1, title: `Talep ${index + 1}`, published: index % 4 !== 0 }))
type SampleRow = (typeof sampleRows)[number]
const columns: readonly TableColumn<SampleRow>[] = [
  { id: 'title', header: 'Form', width: '65%', rowHeader: true, cell: row => row.title },
  { id: 'status', header: 'Durum', cell: row => <Badge tone={row.published ? 'success' : 'neutral'}>{row.published ? 'Yayında' : 'Taslak'}</Badge> },
]

export function DataExamples({ direction }: { direction: 'ltr' | 'rtl' }) {
  const [notice, setNotice] = useState(false)
  const [loading, setLoading] = useState(false)
  return (
    <>
      <Card className={styles.example}>
        <h3>Sanal tablo</h3>
        <p>10.000 örnek kaydı klavye veya kaydırma ile inceleyin.</p>
        <Table label="Örnek formlar" rows={sampleRows} columns={columns} getRowKey={row => row.id} virtual={{ height: 288, rowHeight: 48 }} />
      </Card>
      <div className={styles.pair}>
        <Card className={styles.example}>
          <h3>Toast</h3>
          <Toast.Provider swipeDirection={direction === 'rtl' ? 'left' : 'right'}>
            <Button onClick={() => setNotice(true)}>Bildirim göster</Button>
            <Toast.Root open={notice} onOpenChange={setNotice} tone="success">
              <Toast.Title>Değişiklikler kaydedildi</Toast.Title>
              <Toast.Description>F8 ile bildirime odaklanabilirsiniz.</Toast.Description>
              <Toast.Close asChild><IconButton label="Bildirimi kapat"><CloseIcon /></IconButton></Toast.Close>
            </Toast.Root>
            <Toast.Viewport label="Bildirimler ({hotkey})" />
          </Toast.Provider>
        </Card>
        <Card className={styles.example}>
          <h3>Skeleton ve EmptyState</h3>
          <div className={styles.actions}><Button variant="secondary" aria-pressed={loading} onClick={() => setLoading(value => !value)}>Yükleme görünümü</Button></div>
          {loading ? <div role="status" aria-label="Yükleniyor" className={styles.stack}><Skeleton /><Skeleton /></div>
            : <EmptyState title="Başvuru yok" description={<bdi>Gönderilen başvurular burada görünür.</bdi>} />}
        </Card>
      </div>
    </>
  )
}

const icons = [
  ['AddIcon', AddIcon], ['CloseIcon', CloseIcon], ['CheckIcon', CheckIcon],
  ['ChevronDownIcon', ChevronDownIcon], ['ChevronEndIcon', ChevronEndIcon], ['MenuIcon', MenuIcon],
  ['SearchIcon', SearchIcon], ['FileIcon', FileIcon], ['TextIcon', TextIcon], ['NumberIcon', NumberIcon],
  ['InfoIcon', InfoIcon], ['WarningIcon', WarningIcon], ['StarIcon', StarIcon], ['HeartIcon', HeartIcon], ['TrashIcon', TrashIcon],
] as const

export function IconExamples() {
  return (
    <ul className={styles.iconGrid}>
      {icons.map(([name, Glyph]) => <li key={name}><Glyph /><code>{name}</code></li>)}
    </ul>
  )
}
