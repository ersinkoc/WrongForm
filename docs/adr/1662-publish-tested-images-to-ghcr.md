# ADR 1662 — Sınanan 0.x imajlarını GHCR'de yayımla

Durum: Kabul edildi

## Bağlam

Helm yükseltme provası yayımlanmış bir 0.x imajı ister. Depoda yayımlanmış imaj yoktur. Çekirdek `0.0.0` bildirir ve birinci parti eklentilerin `^0.0.0` aralığı 0.9.0 ile 1.0.0 sürümlerini reddeder.

## Karar

Proje sahibi GitHub Container Registry'yi seçti. `v0.*` etiketi, ana dal CI koşusunda sınanan uygulama ve renderer imajlarını yeniden derlemeden GHCR'ye taşır. Etiket çekirdek sürümüyle eşleşmeli ve ana dal geçmişindeki bir commit'i göstermelidir. Var olan bir sürüm farklı imajla değiştirilmez. GitHub sürümü, iki imajın anonim erişimi doğrulandıktan sonra oluşturulur.

Proje sahibi 2026-12-23'te aday imajların da GHCR'de yayımlanmasını onayladı. **Publish candidate images** iş akışı seçilen CI koşusunun imajlarını tam commit kimliğiyle etiketler ve GitHub sürümü oluşturmaz.

Çekirdek 0.9.0 bildirir. Birinci parti eklentiler `>=0.9.0 <2.0.0` aralığını kullanır.

## Sonuçlar

- GHCR yeni paketi özel oluşturursa sahibi görünürlüğü bir kez açar ve işi yeniden çalıştırır.
- CI imaj arşivi yedi gün saklanır. Etiket bu süre içinde atılır.
- 0.9.0 registry imajları imzasızdır. 1.0 için üretim anahtarıyla imza şartı sürer.
- `^0.0.0` kullanan dış eklentiler aralığını günceller.
