# 0075 — Config TypeScript kaynak yükleme

Durum: Önerildi

## Bağlam

P1-T07g, `wrongform.config.ts` ayarlarını `@oxog/config` ile yükler. npm'deki `1.0.0` dağıtımı `.ts` uzantısını tanıyor. Yükleyicinin ayrıştırıcı kaydı bu uzantıyla eşleşmediği için açıkça verilen dosya boş ayar döndürüyor. Aynı ayar JSON dosyasından yüklendi.

## Karar

`@oxog/config` paketine eşzamansız TypeScript modül kaynağı desteği eklenmesi istenir. Yükleyici, kaynak dosyanın varsayılan export'undaki ayar nesnesini okumalı ve açıkça verilen dosyada yükleme hatasını ayar değerlerini göstermeden bildirmelidir. Dağıtım testi yayımlanan paket üzerinden `wrongform.config.ts` dosyasını yüklemelidir.

## Sonuçlar

Dosya tabanlı sunucu açılışı TypeScript kaynağı yayımlandığında tamamlanabilir. Ortam ayarları için ADR 0057 de geçerlidir.

[Config npm dağıtımı](https://www.npmjs.com/package/@oxog/config/v/1.0.0)
