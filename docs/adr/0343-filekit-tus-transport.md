# ADR 0343 — FileKit ile dolduranın tus aktarımını sürdür

Durum: Kabul edildi

## Bağlam

`@oxog/filekit` 1.2.3 özel parçalama protokolü sağlıyor. Dolduranın WrongForm taslağı sunucunun tus aktarım konumuna bağlanmalı.

## Karar

FileKit'e `@oxog/filekit/tus` taşıyıcısı eklenir. WrongForm, kilitli FileKit sürümüne `pnpm patch` uygular. Eklenti mevcut kırpma ve boyutlandırma akışından çıkan dosyayı FileKit ile aktarır.

Taşıyıcı `POST`, `HEAD`, `PATCH` ve `DELETE` çağrılarını yönetir. Her başarılı parça sunucunun onayladığı kadar ilerler. Geçici ağ veya ofset hatasında sunucudaki konumu sorgular. Kanıt yalnız yapılandırılmış origin'deki aktarım adresine gider. Kaynak URL değişimi tarayıcı yönlendirmesiyle izlenmez.

## Sonuçlar

Bir parça gönderilip yanıtı kaybolsa da istemci aynı baytları tekrar eklemez. WrongForm, yerel dosya yolu veya npm yayını beklemeden dondurulmuş kilitle kurulabilir.
