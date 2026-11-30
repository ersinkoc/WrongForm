# 0048 — SDK çekirdek servis cepheleri

Durum: Kabul edildi

## Bağlam

Eklentiler çekirdek servislere public SDK üzerinden erişir. Uygulama içi kayıtlar gizli veri ve depolama ayrıntıları içerebilir.

## Karar

Form, submission, dosya, belge, bildirim ve AI işlemlerini tenant bağlamına bağlı dar cephelerle tiple. Submission listesinde Faz 3 sorgu dilini, AI çağrısında gateway akışını kullan. Belge isteği kuyruk iş kimliği verir.

## Sonuçlar

Eklentiler kernel iç tiplerini içe aktarmaz. Cephe tanımları ilgili çalışma zamanı özelliklerinden önce yayımlanabilir.
