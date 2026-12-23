# ADR 1672 — 50 milyon yanıt ölçümünü aday regresyonuyla birlikte kabul et

Durum: Kabul edildi

## Bağlam

ADR 1281 tam hedef için yalnız 50 milyon yanıtlı koşuyu kabul eder. Bu ölçüm bir kez yapıldı ve P95 sınırın altında kaldı. Her 1.0 adayında tekrarı 100 GB'tan fazla disk, saatler ve ayrı bir koşucu ister. Proje sahibi 50 milyon hedefini korudu, kayıtlı ölçümün kanıt sayılmasına ve adayda yaklaşık 10 milyon yanıtlı bir koşu yapılmasına karar verdi.

## Karar

Kapasite provasına `regression` modu eklenir. Mod, tam provanın kuruluş, sürüm ve ölçülen form boyutlarını korur ve toplam yanıtı 10 milyona indirir. Aday raporu iki koşul birlikte sağlanınca kapasiteyi kabul eder: adayın temiz kaynağından alınmış başarılı regresyon ve depodaki geçerli 50 milyon ölçümü. P95 sınırı iki ölçümde de 500 ms'dir. Adayın kendi tam koşusu da kabul edilmeyi sürdürür.

## Sonuçlar

- Kayıtlı ölçüm tek başına bir adayı kabul ettirmez ve commit bilgisi taşımaz. Rapor iki kaynağı ayrı gösterir.
- Yalnız 10 milyonun üzerinde görünen bir gerileme bu yolla yakalanmaz. Gelen kutusu sorgusunu veya yanıt tablosunun indekslerini değiştiren sürümde tam prova yeniden yapılır.
