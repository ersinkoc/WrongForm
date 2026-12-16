# ADR 1331 — Posta kodunu yazmadan önce alan odağını doğrula

Durum: Kabul edildi

## Bağlam

[Masaüstü Safari x64 koşusu](https://github.com/ersinkoc/WrongForm/actions/runs/49851182641/job/153610576390) posta kodunu tek komutla ve yeniden karakter karakter girdiğinde beklenen tam değeri alamadı. Posta alanından hemen önce ilçe seçimi yapılıyor. Yazma komutları tamamlandı, ancak alan odağı ölçülmemişti.

## Karar

Posta kodu provasının her denemesinde alanı temizledikten sonra açıkça odakla ve belgenin etkin öğesinin aynı alan olduğunu denetle. Ardından mevcut yerel WebDriver komutunu uygula ve tam değeri doğrula. Odak doğrulanamazsa prova alan adıyla birlikte hata verir.

## Sonuçlar

Prova, tuşları önceki kontrole göndermeden durabilir. Alan değeri yine yerel WebDriver girdisiyle değişir ve tam değer denetimi korunur.
