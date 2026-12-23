# ADR 1674 — Sıralama alanı

Durum: Kabul edildi

## Bağlam

Tercih ve önceliklendirme formları seçeneklerin sırasını toplamak ister. `rating` ve `scale` her seçeneğe ayrı puan verir, sıra üretmez (issue #3).

## Karar

- `core-fields/ranking` statik seçeneklerin anahtarlarını sıralı `string[]` olarak saklar. İlk öğe en üst tercihtir.
- Yanıt boş başlar. Seçenekler önceden sıralı gösterilseydi, dokunulmayan bir liste gerçek bir tercih gibi kaydedilirdi.
- `maxRank` istenen sıra sayısıdır ve varsayılanı seçenek sayısıdır. `minRank` verilmezse bütün sıralar zorunludur. Sunucu tekrar eden, bilinmeyen ve eksik sıraları reddeder.
- Sıra, sürükleme tutamacıyla, klavyeyle veya yukarı ve aşağı düğmeleriyle değişir. Tek tıklamalı düğmeler sürükleyemeyen kullanıcılar içindir. Dokunma hedefleri en az 44 pikseldir.
- Dışa aktarmada her sıra bir kolondur ve hücrede seçeneğin etiketi bulunur. PDF numaralı liste basar.

## Sonuçlar

- Veri seti ve eklenti kaynaklı seçenekler bu alanda kullanılmaz. Seçeneklerin sonradan değişmesi sırayı eksiltirdi.
- Yanıt dağılımı grafiği bir seçeneğin kaç yanıtta sıralandığını sayar, ortalama sırayı göstermez.
- Seçenek sayısı `maxRank` altına inerse form ayarı geçersiz olur ve yayımlanamaz.
