# 0004 — ICU mesajları

Durum: Kabul edildi

## Bağlam

@oxog/i18n 0.1.2 dil geçişini ve fallback'i destekliyor. ICU eklentisi basit `count` ve `gender` örneklerini işliyor. Genel değişken adları ve Lehçedeki `few` gibi dile özgü çoğul kategorileri çalışmıyor.

## Karar

Uygulama mesajlarında şartnamedeki ICU biçimi korunur. Genel `plural` ve `select` desteği @oxog/i18n'e eklenecek. Sayısal eşleşmeler dil kategorilerinden önce değerlendirilir. İç içe seçenekler ve `#` gösterimi mesajın bulunduğu dilde çözülür. Mevcut `{{argüman}}` biçimi çalışmaya devam eder.

## Sonuçlar

Kabul, Türkçe ve İngilizce örneklerin yanında Lehçedeki `few` ve Arapçadaki `two` gibi kategorilerle ölçülür. Genel npm sürümü hazır olana kadar ADR 0123'teki bütünlük ve lisans denetimleriyle doğrulanmış çalışma arşivi kullanılabilir.

Yerel `ersinkoc/i18n@ad2fc94` kaynağından üretilen `@oxog/i18n` ve `@oxog/i18n-react` 0.1.3 arşivleri ikinci temiz derlemede bayt düzeyinde eşleşti. Her ikisi MIT lisansını içerir ve pnpm kilidi SHA-512 bütünlüğünü kaydeder. Temiz tüketicide React 19 ile ESM, CommonJS ve `skipLibCheck` kullanmadan NodeNext tip denetimi geçti.

WrongForm'un Türkçe ve İngilizce kurtarma kodu mesajları tekil ve çoğul değerleri biçimlendirdi. Temiz Compose kurulumunda Chromium, gösterilen 10 kurtarma kodunun sayısını metinde okudu. Kaynak ve PostgreSQL doğrulamaları 1.266 ve 51 testle geçti.

[ICU MessageFormat](https://unicode-org.github.io/icu/userguide/format_parse/messages/)
