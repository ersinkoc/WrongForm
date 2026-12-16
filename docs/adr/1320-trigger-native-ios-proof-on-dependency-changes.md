# ADR 1320 — Paket girdisi değişikliklerinde iPhone provasını başlat

Durum: Kabul edildi

## Bağlam

ADR 1319, yayımlanmış formun iOS Safari 16.0'da açılması için StrKit dağıtımını pnpm yamasıyla düzeltir. Değişiklik kilit dosyasını ve paket yamasını değiştirdiği için ana dala gönderildiğinde iPhone işini otomatik başlatmadı.

## Karar

iPhone iş akışının ana dal yol filtresine kök paket tanımı, pnpm kilidi, çalışma alanı ayarları ve paket yaması dizinini ekle. Mevcut prova dosyaları ve elle başlatma seçeneği korunur.

## Sonuçlar

Bağımlılık çözümlemesi veya bir paket yaması değiştiğinde gerçek iOS 16.0 Safari kabulü otomatik çalışır. Yalnız dokümantasyon değişiklikleri iPhone çalıştırma süresi tüketmez.
