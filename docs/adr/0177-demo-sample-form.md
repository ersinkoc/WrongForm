# 0177 — Demo kuruluşunda örnek form taslağı

Durum: Kabul edildi

## Bağlam

Demo kurulumu planları ve çalışma alanlarını oluşturuyor. Düzenleyicinin alan ayarlarını, sayfa gezinmesini ve koşullu alanlarını görmeye hazır bir taslak da gerekir.

## Karar

- `seed-demo`, demo kuruluşunda etkin çekirdek alan sürümü örneği destekliyorsa kök çalışma alanına bir Türkçe örnek taslak ekler.
- Örneğin kimliği demo kuruluşunun ULID'sinden türetilir. İlk slug `demo-ekip-talebi` olur. Mevcut taslağı ve çakışan formu güncellemez. Komut mevcut örneğin kimliğini döndürür.
- Örnek, ana form oluşturma tablosuna kuruluş kapsamındaki rol ve RLS ile yazılır. İlk oluşum standart `form.created` olayını üretir. Örnek taslak kipinde kalır.

## Sonuçlar

Demo kurulumunu yeniden çalıştıran yönetici örnek üzerinde yaptığı düzenlemeleri korur. Alan eklentisi hazır olduğunda önceden kurulmuş demo kuruluşu da örneği alabilir.
