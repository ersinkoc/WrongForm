# ADR 1292 — Compose provasındaki kurulum birimlerini koru

Durum: Kabul edildi

## Bağlam

GitHub'daki SMTP provasında ilk tarayıcı girişi geçti. İkinci başlatma Mailpit'i çalışıyor gördü ve konteyner daha sonra sıfır durum koduyla kapandı. Compose hazır olma denetimi başarısız oldu.

## Karar

Provanın kendi Compose projesindeki konteynerleri ve ağı kaldır, adlandırılmış birimleri koru. Aynı projeyi ve imajı yeniden başlat. Kurulum dosyalarının özetini, ikinci girişi ve denetim zincirini doğrula.

## Sonuçlar

Konteynerlerin yeniden oluşturulması, kurulum ve PostgreSQL verilerinin kalıcı birimlerden açıldığını sınar. Prova temizliği yalnız test projesinin kaynaklarını kaldırır.
