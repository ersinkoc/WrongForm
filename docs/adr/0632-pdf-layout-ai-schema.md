# ADR 0632 — PDF tasarımı için yerleşik üretim şeması

Durum: Kabul edildi

## Bağlam

Tasarım şeması eklenti bloklarına serbest biçimli JSON özellikleri verir. Yerel modelin yapılandırılmış çıktı ayrıştırıcısı bu JSON'un kök başvurusunu reddeder.

## Karar

PDF tasarım katkısı isteğe bağlı bir üretim şeması bildirebilir. Birinci parti tasarımcı bunu mevcut yerleşik bloklarından oluşturur. AI çıktısı önce üretim şeması, ardından tam düzen şeması ve varlık planıyla doğrulanır. Mevcut belge biçimi ve elle eklenen eklenti blokları aynı tam şemayı kullanır.

## Sonuçlar

Model yerleşik blokların yeteneklerini alır. Eklentiye ait serbest JSON bölümü modelin çıktı gramerine girmez.
