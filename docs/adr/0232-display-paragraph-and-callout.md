# 0232 — Paragraf ve vurgu kutusu

Durum: Kabul edildi

## Bağlam

Form kuran kişi açıklama, bağlantı ve önemli notları cevap alanlarından bağımsız yerleştirebilmeli.

## Karar

- Paragraf yerelleştirilmiş metin, kalın ve italik vurgu, satır sonu ve açık HTTP(S) bağlantısı sunar. İçerik React düğümleriyle çizilir. Yazılmış HTML düz metin olarak kalır.
- Paragrafın `text` özelliği SDK üzerinden WFX şablonu olarak ilan edilir. İfade sonucu kendi kapsamındaki düz metne eklenir. Markdown biçimi ve bağlantı adresi yazılan kaynak tarafından belirlenir.
- Pano, ilan edilen metin şablonlarındaki alan başvurularını diğer ifadelerle aynı kapsam kurallarıyla yeniden bağlar.
- Vurgu kutusu yerelleştirilmiş düz metni bilgi, uyarı veya başarı tonuyla gösterir. Ton renk dışında erişilebilir bir ad da taşır.

## Sonuçlar

İki öğe de cevap üretmez. Düzenleyici, yayın denetimi ve önizleme aynı içerik sözleşmesini kullanır.
