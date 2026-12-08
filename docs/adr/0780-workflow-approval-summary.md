# ADR 0780 — Dış onayda seçilmiş yanıt özeti

Durum: Kabul edildi

## Bağlam

Dış onaycı karar vermek için ürün sahibinin yayımladığı kısa bir yanıt özetini görebilir.

## Karar

- Onay adımı en çok 12 üst düzey alanı açıkça seçer. Yeni ve eski davranışta boş seçim özet oluşturmaz.
- Yayın seçimi hassas alanı, dosyayı veya tekrar içi alanı reddeder. Okuma, özgün ve güncel form yayınındaki alan kapsamını yeniden karşılaştırır.
- Geçerli görev bağlantısı yalnız seçilen alan etiketleri ve basit değerleri gösterir. Düz metin uzunluğu sınırlıdır. E-posta, olay ve takip sayfası bu veriyi taşımaz.

## Sonuçlar

Form sahibi her onay adımındaki görünür alanları seçer. Hassasiyet değişikliği veri okumayı hemen daraltır.
