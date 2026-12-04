# ADR 0484 — Belge üretimindeki hook sözleşmesi

Durum: Kabul edildi

## Bağlam

Kurulu eklentiler baskı biçimini değiştirebilir veya üretilen PDF'yi işleyebilir. Belge servisi kaynak yanıt kapsamını ve arşivlenen baytların özetini korur.

## Karar

`document.beforeRender`, yanıt kimliği, numara, oluşturma anı, durum anahtarı ve şablon sürümü ile `model.options` alır. Yalnız kâğıt, yön, kenar boşlukları ve boş alan seçimini değiştirebilir. Eklentiye bu hook'ta yayın şeması, ham değerler ve engine durumu verilmez.

`document.afterRender`, belge ve kaynak kimlikleri ile üretilen baytları alır. Sonuç `Uint8Array`, en fazla 32 MiB ve PDF başlıklı olmalıdır. Her iki hook da işin etkin kuruluş bağlamında ve yayım işlemi başlamadan önce çağrılır. Veto ve hatalar mevcut kapalı hata politikasıyla yayımı durdurur.

## Sonuçlar

Özel dosya, belge kaydı ve tamamlanma olayı aynı son SHA-256 değerini alır. Tekrarlanabilir çıktı isteyen eklentiler, eşit girdide eşit dönüş üretir.
