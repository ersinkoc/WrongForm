# ADR 0613 — AI çevirisinde ifadeleri ve bağlantı hedeflerini koru

Durum: Kabul edildi

## Bağlam

Form metinleri WFX interpolasyonu ve tıklanabilir bağlantı içerir. Çeviri dilbilgisini ve bağlantı etiketini değiştirebilir.

## Karar

Doğrulayıcı interpolasyon kaynaklarını şemanın mevcut ayrıştırıcısıyla okur. Desteklenen doğrudan Markdown bağlantısının hedefi tümüyle karşılaştırılır. Her bir değer için kaynakta ve çeviride görülen tekrar sayısı aynı olmalıdır. Sıra serbesttir. Değişen ifade ve değişen bağlantı için ayrı geri bildirim üretilir.

## Sonuçlar

Çeviri doğrulaması sunucu ve inceleme arayüzünde aynı sonucu verir. Etiket metni ve cümle düzeni çevrilebilir.
