# ADR 0389 — Tenant SMTP yönlendirmesi

Durum: Kabul edildi

## Bağlam

Kuruluşlar form e-postalarını kendi gönderen adresleri ve SMTP kimlik bilgileriyle iletebilmelidir. Platformun kimlik, davet ve giriş e-postaları ayrı bir yapılandırmaya sahiptir.

## Karar

Etkin `notify-smtp` eklentisinin tenant ayarı form bildirimlerinde platform varsayılanını ezer. SMTP adresi, gönderen ve kullanıcı adı eklenti ayarında, parola tenant sır deposunda tutulur. Tenant, platformun mevcut SMTP uç noktasını veya kurulumun `security.tenantSmtpRelays` listesine eklediği uç noktaları seçebilir.

Uç nokta şema, sunucu adı ve etkin portla karşılaştırılır. Açıkça seçilmiş ancak geçersiz tenant ayarı teslim hatası oluşturur. Tenant ayarı yoksa platform varsayılanı kullanılır.

## Sonuçlar

Form alındı ve ekip e-postaları tenant yönlendirmesini kullanır. Platform e-postaları kendi SMTP ayarıyla çalışır.
