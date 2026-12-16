# ADR 1330 — Yerel tarayıcı provasının posta kodunu bütün olarak gir

Durum: Kabul edildi

## Bağlam

[Masaüstü Safari x64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49841570997/job/153576342340) formun adres adımına ulaştı. SafariDriver, posta kodunun karakter karakter girilmesinden sonra beklenen değeri iki denemede de döndürmedi.

## Karar

Yerel tarayıcı adres provasının posta kodunda ADR 1327'deki tek WebDriver komutunu ilk denemede kullan. Baştaki sıfırı metnin parçası olarak gönder ve alanı tam değerle karşılaştır. Eşleşme yoksa mevcut karakter girişini bir kez dene.

## Sonuçlar

Değer denetimi ve formun kaydedilme şartı korunur. Diğer alanların giriş sırası bu kararın kapsamı dışındadır.
