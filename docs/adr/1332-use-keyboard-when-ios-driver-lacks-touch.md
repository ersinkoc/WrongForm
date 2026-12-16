# ADR 1332 — iOS sürücüsü dokunmayı desteklemiyorsa klavye kullan

Durum: Kabul edildi

## Bağlam

[Gerçek iOS 16.0 koşusunda](https://github.com/ersinkoc/WrongForm/actions/runs/49848386855/job/153600557533) SafariDriver formu açtı ve W3C dokunma isteğini `not implemented` ile reddetti. Aynı yanıt [WebKit hata kaydında](https://bugs.webkit.org/show_bug.cgi?id=218232) da belgeleniyor.

## Karar

Yalnız dokunma komutu `not implemented` döndürürse o iPhone oturumunda klavye yolunu kullan. Radyo etiketinden ilişkili düğmeyi çöz. Kontrolün etkin öğe olduğunu doğrula ve [WebDriver Element Send Keys](https://www.w3.org/TR/webdriver2/#element-send-keys) ile Boşluk tuşu gönder. Diğer sürücü hataları özgün şekilde döner.

## Sonuçlar

Prova uygulamanın gerçek klavye davranışını kullanır ve tüm gönderim denetimlerini korur. Yerel WebKit dokunma kanıtı, bu iPhone sürücüsünün dokunma desteğini doğrulamaz.
