# 0178 — Alan paletinde gruplar ve klavye araması

Durum: Kabul edildi

## Bağlam

Alan türleri arttıkça düz bir liste ve yalnız görünen ada göre arama yeterli olmayacak. Palet, katalogdaki kategori bilgisini taşımalıdır.

## Karar

- Palet, alanları katkı kataloğunun kategorilerine göre toplar. Grup başlıkları arayüz dilindedir. Arama görünen adı, tipin kısa kimliğini ve grup adını kullanır.
- Tasarımda `/` tuşu alanlar sekmesini seçer ve aramayı odaklar. Dar ekranda palet dialog olarak açılır. Metin girdileri ve etkin dialoglar kendi klavye davranışını kullanır.

## Sonuçlar

Katalogda etkin alanlar var olan tıklama ve sürükleme yollarını korur. Alan aramasına ulaşmak, form yapısı açıkken de tek kısayolla mümkündür.
