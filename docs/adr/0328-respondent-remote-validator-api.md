# ADR 0328 — Yayımlanmış formun uzak doğrulayıcısını çalıştır

Durum: Kabul edildi

## Bağlam

Uzak doğrulayıcı tarayıcıdan tetiklenebilir. Dolduranın bearer kanıtı yalnız bir yayına ve o yayında kullanılan katkılara yetki verir.

## Karar

Uç nokta `validatorId`, alan yolu ve çözülmüş parametreler alır. Yol, bölümleri aynı kapsamda ve tekrar gruplarını ayrı kapsamda izleyerek kilitli yayındaki alana çözülür. Yayımlanan kuralda olmayan parametreler kabul edilmez. Sabitler sunucudaki kuraldan alınır. İfade parametreleri eklenti şemasıyla doğrulanır.

Katkının eklentisi tenant için etkinken ve kurulu sürüm yayın kilidiyle eşleşirken çağrı yapılabilir. Doğrulayıcı oturum tenant'ı, dili ve iptal sinyaliyle çalışır. İstek verileri loglanmaz. İşlem, oturum kilidi bırakıldıktan sonra ve en çok 15 saniyelik son tarihle çalışır.

IP başına dakikada 240, oturum başına dakikada 60 çağrı sınırı vardır. Sonuçta JSON veri, geçerlilik ve isteğe bağlı mesaj anahtarı döner. Uygun katkı yoksa servis geçici olarak kullanılamıyor cevabı verir.

## Sonuçlar

Form önizleme sonucu yalnız doldurma arayüzüne bilgi verir. Gönderim sırasında parametreler ve geçerlilik sunucuda yeniden hesaplanır.
