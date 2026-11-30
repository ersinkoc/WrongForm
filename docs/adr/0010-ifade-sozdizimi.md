# 0010 — İfade sözdizimi

Durum: Kabul edildi

## Bağlam

05 numaralı şartnamenin grameri `not` operatörünü karşılaştırmadan sonra uygular. Öncelik tablosu `not` ile eksi işaretini aynı sıraya koyuyordu. Dizge kaçışları ve tanılama indeksleri belirtilmemişti.

## Karar

Gramer geçerlidir ve öncelik tablosu onunla eşlenir. `not a == b` bir karşılaştırmanın sonucunu tersine çevirir. `!` aynı işlemi yapar. AST operatör takma adlarını tek biçimde taşır. Hatalar UTF-16 aralıkları taşır. Parantez ve diğer sözdizimi iç içe geçmeleri AST ile aynı derinlik sınırına tabidir.

## Sonuçlar

Yazıcı kanonik dizgeler ve parantezler üretir. Ayrıştırıcı ve yazıcı aynı AST ile gidiş-dönüş testinden geçer.
