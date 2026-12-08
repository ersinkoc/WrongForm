# ADR 0942 — Webhook planlamasının iki tablo düzeniyle uyumu

Durum: Kabul edildi

## Bağlam

İlk webhook teslimatının kısmi benzersiz indeksi, bölüm tarihini içermediği için aylık tablonun üzerinde bulunamaz.

## Karar

Planlayıcı her özgün teslimatı, mevcut çağıran rolüyle çalışan `core.write_webhook_delivery_plan` üzerinden ekler. Eski tablonun kısmi indeksi veya yeni özel kimlik dizini aynı uç ve olay için tekrar eklemeyi engeller. Yalnız bu iki kısıtın ihlali idempotent kabul edilir.

## Sonuçlar

Bir olayın başka uçlara teslimatları planlanır. Yeniden teslimat yolu ve kuruluş kapsamı korunur. Uyumlu planlayıcı, bölümlü tabloyu etkinleştirmeden önce dağıtılabilir.
