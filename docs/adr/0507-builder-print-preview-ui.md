# ADR 0507 — Builder'da gerçek PDF sayfa önizlemesi

Durum: Kabul edildi

## Bağlam

Kâğıt kılavuzu ayarları hemen gösterir. Düzenleyen kişi gerçek kırılımları ve örnek yanıtlarla oluşan sayfaları da görebilmelidir.

## Karar

Baskı sekmesi, taslak kaydı tamamlanınca ve denetimler 250 ms durulunca sunucudan seçili dil ve örnek senaryo için PNG sayfalarını ister. Revizyon veya senaryo değişirse eski istek iptal edilir. Kâğıt kılavuzu yükleme ve hata durumlarında kullanılabilir.

Kullanıcı sayfalar arasında gezinir. Önizleme kişiye ve forma ait tarayıcı senaryolarını kullanır. Sayfalar paylaşılan görsel kanvasta çizilir.

## Sonuçlar

Editördeki sayfa görünümü otomatik PDF oluşturucusunun çıktısını yansıtır. Şablon seçimi ve alan bazlı baskı işaretleri P4-T05'in kalan işleridir.
