# 0075 — Config TypeScript kaynak yükleme

Durum: Önerildi

## Bağlam

P1-T07g, `wrongform.config.ts` ayarlarını `@oxog/config` ile yükler. npm'deki `1.0.0` dağıtımı `.ts` uzantısını tanıyor. Yükleyicinin ayrıştırıcı kaydı bu uzantıyla eşleşmediği için açıkça verilen dosya boş ayar döndürüyor. Aynı ayar JSON dosyasından yüklendi.

## Karar

`@oxog/config` paketine eşzamansız TypeScript modül kaynağı desteği eklenmesi istenir. Yükleyici, kaynak dosyanın varsayılan export'undaki ayar nesnesini okumalı ve açıkça verilen dosyada yükleme hatasını ayar değerlerini göstermeden bildirmelidir. Dağıtım testi yayımlanan paket üzerinden `wrongform.config.ts` dosyasını yüklemelidir.

Yerel düzeltme Node'un yerleşik TypeScript desteğiyle `.ts` ve `.mts` dosyalarını keşfeder. `cwd` üzerinden çözülen açık yollar son katman olarak birleşir. Dosya yenilemesi değişen başlangıç modülünü yeniden yükler. Dosyanın import ettiği modüller Node'un önbellek kurallarına tabidir. [Node.js TypeScript modülleri](https://nodejs.org/api/typescript.html)

## Sonuçlar

Dosya tabanlı sunucu açılışı TypeScript kaynağı yayımlandığında tamamlanabilir. Ortam ayarları için ADR 0057 de geçerlidir.

Yerel düzeltmede 861 kaynak testi geçti. `npm pack` arşivinden temiz kurulan paket Node 24 ve 26'da altı dağıtım testini geçti. ESM ve CommonJS için NodeNext tipleri doğrulandı. Yüklenen `wrongform.config.ts`, WrongForm şemasında havuz, çalışma modu ve oturum süresi varsayılanlarını aldı. `P1-T07g` yeni npm sürümlerini bekliyor.

[Config npm dağıtımı](https://www.npmjs.com/package/@oxog/config/v/1.0.0)
