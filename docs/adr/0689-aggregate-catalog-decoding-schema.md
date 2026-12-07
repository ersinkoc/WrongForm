# ADR 0689 — Toplama modelinin çıktı şemasını alan kataloğuna bağla

Durum: Kabul edildi

## Bağlam

Üçüncü istemde rol bilgisi katalogda yer alıyor. Sağlayıcıya gönderilen genel sorgu şeması ise katalog dışı alan adlarını ve uyumsuz alan türlerini de kabul ediyor. Ölçümde 22 plan derleyici alan veya işlem kontrolünden geçemedi.

## Karar

Plan için ortak sorgu sınırlarını ve koşul dilini yeniden kullanan bir VLD çıktı şeması oluştur. Filtre alanları izinli katalogdan gelir. Sayısal ölçü, kategori grubu ve takvim grubu kendi alan listelerini kullanır. Sağlayıcı yanıtı mevcut sorgu şeması ve derleyiciyle denetlenir.

## Sonuçlar

JSON Şema destekleyen sağlayıcı, alan türünü çıktı üretirken uygular. Yetki, yayın ve gizlilik denetimleri mevcut yürütme yolunda çalışır.
