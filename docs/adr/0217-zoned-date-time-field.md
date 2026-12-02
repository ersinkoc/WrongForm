# 0217 — Tarih ve saati açık saat dilimiyle kaydet

Durum: Kabul edildi

## Bağlam

Randevu formunda aynı yerel saat, yaz saati geçişinde iki farklı ana karşılık gelebilir. Bazı saatler bir geçişte hiç yaşanmaz.

## Karar

- Alan varsayılan olarak katılımcı saat dilimini kullanır. Düzenleyici, Radix destekli bir listeden sabit IANA dilimi seçebilir. Tarih ve saat ayrı klavye denetimleriyle yazılır.
- Saat ileri alınırken atlanan yerel zaman geçersizdir. Saat geri alınırken oluşan iki geçerli anın UTC farkları gösterilir ve katılımcı açıkça birini seçer. Tamamlanmamış giriş görünür kalır ve kayıt doğrulamasından geçmez.
- Tam yanıt saniye hassasiyetli `YYYY-MM-DDTHH:mm:ssZ` metnidir. Aynı alan açıkken zaman damgası seçilen dilimde gösterilir. Dışa aktarım UTC değerini taşır.
- Takvim Kairos kullanmayı sürdürür. Kairos için takip notu iki geçerli anı döndüren seçenek ve 1–99 yıllarında saat dilimi dönüşümü testidir. Yerel an çözümlemesi için MIT lisanslı `temporal-polyfill` modülünün yerel girişi kullanılır. Küresel `Temporal` değiştirilmez.

## Sonuçlar

Saklanan yanıt kesin bir anı gösterir. Yakın tarihli Chromium ve Temporal bulunmayan tarayıcılar aynı alan sözleşmesini kullanır.

- [Temporal saat dilimi sözleşmesi](https://tc39.es/proposal-temporal/docs/timezone.html)
- [Yerel Temporal modülü](https://github.com/fullcalendar/temporal-polyfill/blob/main/polyfill/README.md)
