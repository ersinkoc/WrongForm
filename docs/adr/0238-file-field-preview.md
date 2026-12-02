# 0238 — Dosya alanı ve yerel önizleme

Durum: Kabul edildi

## Bağlam

Form tasarımcısı dosya alanının sınırlarını düzenleyebilmeli ve teslimden önce seçme, bırakma ve kaldırmayı form akışında deneyebilmelidir.

## Karar

- `core-fields/file` cevap olarak `FileRef[]` saklar. Alan `accept` ile uzantı, MIME türü veya HTML medya grubunu, `maxFiles` ile dosya sayısını, `maxSizeMb` ile 1.048.576 bayt birimli her dosya sınırını belirtir. Yeni alan bir adet en çok 10 MiB dosya kabul eder.
- Tasarım görünümü seçme alanını gösterir. Salt okunur görünüm dosya adı ve boyutunu gösterir. Önizlemede seçim ve bırakma aynı sınırları kullanır. Dosya kaldırıldığında odak seçim düğmesine döner.
- Düzenleyici önizlemesi mevcut `UploadApi` üzerinden geçici dosya metadata'sı üretir. Dosya içeriği tarayıcıdan çıkmaz. Faz 3 gerçek dosya servisi ve sunucu tarafı içerik denetimini uygular.
- Dosya tipi seçimi tarayıcının yerel dosya seçicisini kullanır. Kabul belirteçleri [HTML File Upload](https://html.spec.whatwg.org/multipage/input.html#attr-input-accept) sözleşmesini izler.

## Sonuçlar

Alan sınırları ve hata mesajları gerçek önizleme motorunda denenebilir.
