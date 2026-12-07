# ADR 0650 — Sentetik kağıt formlarda dijitalleştirme değerlendirmesi

Durum: Kabul edildi

## Bağlam

Bir örnek sayfa, farklı form düzenlerinde alan bulma ve tip eşiklerini ölçmeye yetmez.

## Karar

25 yerel sentetik form PDF ve PNG olarak üretilir. Alan eşleşmesinde Unicode, harf büyüklüğü, noktalama ve boşluk düzenlenir. Bir beklenen alan bir kez eşleşebilir. F1 bulunan, kaçırılan ve fazladan alanlardan hesaplanır. Tip doğruluğu eşleşen alanlarda ölçülür.

## Sonuçlar

Kayıtlı koşu üretim parser'ını ve ölçüm hesabını denetler. Referans koşusu seçili yerel modelin özetini ve her formun ölçümünü kaydeder. Referans çalışması başarılı örnekleri ayrı bir ilerleme dizinine atomik yazar. `--resume` aynı model özeti, veri kümesi, üretim istemi ve dosya hazırlama kodu doğrulanınca kalan veya başarısız örnekleri işler. Rapor yalnız sentetik örneklere dayanır.
