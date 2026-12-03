# ADR 0365 — Dolduranın gönderim isteğini doğrula

Durum: Kabul edildi

## Bağlam

Gönderim, doldurma oturumuna ve yayımlanmış kurallara bağlıdır. Tarayıcı ham cevap ve ziyaret ipuçlarını gönderir.

## Karar

Oturum kanıtından tenant, ilk açılış saati, doğrulamalar ve sabit yayın alınır. Kötüye kullanım kontrolü kancalardan ve katkılardan önce çalışır. Korumanın kullandığı süre, sunucu saati ile ilk açılış arasındaki negatif olmayan farktır.

`submission.beforeValidate` ham JSON cevaplarını işler. Sonuç yeniden sınırlandırılır. Motor yalnız ulaşılmış etkin değerleri çıkarır ve yayın zorunlu kılıyorsa saklı iletişim doğrulamasını arar. `submission.validate` bu kanonik cevapları görür ve alan yolu olan hata ekleyebilir. Uzak katkılar ve kancalar oturum satırı kilitli tutulmadan çalışır. Kayıt işlemi sırasında oturum kanıtı, dil, doğrulanmış değerler, saat dilimi ve yayın katkıları tekrar kontrol edilir.

Yanıt düz metin onayını veya güvenli yönlendirmeyi taşıyan yapılandırılmış JSON döner. Sessiz ret yayın onayına uygun bir mesajla 200 üretir ve kayıt yazmaz.

## Sonuçlar

Doldurma arayüzü hatayı ilgili alana geri götürebilir. Başka bir sekmede eşzamanlı oturum değişikliği eski doğrulama sonucu üzerinden kalıcı yazıma yol açmaz.
