# ADR 0729 — İnsan adımlarının karar sözleşmesi

Durum: Kabul edildi

## Bağlam

Onay, düzeltme ve görev adımları ortak atanmış görev kaydı üzerinden ilerler.

## Karar

İlk karar kipi gelen kararı kullanır. Tüm kararlar kipinde red ve düzeltme isteği adımı kapatır; onay için tüm etkin görevler tamamlanır. Nisap kipinde onaylar sayılır, düzeltme isteği adımı kapatır ve gerekli onay sayısı artık mümkün değilse red verilir. Devre dışı görevler oy sayısına katılmaz. Düzeltme adımı yalnız dolduranın tamamlanan görevini kabul eder, normal görevde kontrol listesi taşınır. SLA ayarı görev etkisine eklenir ve zaman aşımı yalnız açıkça seçildiğinde sonuç üretir.

## Sonuçlar

Bildirim, karar yetkisi, görevin kalıcılığı ve zamanlama konağa aittir. Aynı karar anlık görüntüsü aynı adım sonucunu üretir.
