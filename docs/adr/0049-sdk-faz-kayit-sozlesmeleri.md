# 0049 — SDK faz kayıt sözleşmeleri

Durum: Kabul edildi

## Bağlam

Katkı tabloları Faz 2–8 için sunucu ve istemci girişlerini tanımlar. Sunucu sağlayıcıları ve istemci bileşenleri farklı çağrı bağlamları kullanır.

## Karar

Sunucu kayıtlarını ilgili fazdaki sağlayıcı, workflow ve içerik sözleşmelerine bağla. İstemci kaydı, sunucudaki yerel katkı adıyla eşleşen bileşeni veya istemciye ait davranışı alır. Yayımlanan türler uygulama içi servislerden bağımsızdır.

## Sonuçlar

Eklenti yazarları Faz 2–8 katkılarını derleme sırasında doğrulayabilir. İlgili runtime yetenekleri kendi faz görevlerinde etkinleşir.
