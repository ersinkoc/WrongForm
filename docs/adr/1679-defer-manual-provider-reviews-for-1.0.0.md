# ADR 1679: 1.0.0 için elle yapılan üç incelemeyi ertele

Durum: Kabul edildi

## Bağlam

Aday kabulü Stripe ve iyzico sandbox raporları ile Acrobat Reader incelemesini ister. Bunlar proje sahibinin hesaplarını ve Acrobat kurulumunu gerektirir. `df703bd4` adayında bütün otomatik denetimler geçti, üç inceleme yapılmadı. Proje sahibi 2026-12-24'te 1.0.0'ın bu incelemeler beklenmeden yayımlanmasına karar verdi.

## Karar

- Çekirdek sürümü tam olarak `1.0.0` olan adayda verilmemiş Stripe, iyzico ve Reader raporu ertelenmiş sayılır. Rapor bunları `manualAcceptance.deferred` altında listeler ve `passed` değerini `false` bırakır.
- Verilmiş ama başarısız, geçersiz veya başka commit'e ait rapor adayı reddettirmeyi sürdürür.
- Otomatik denetimlerin hiçbiri gevşetilmez.
- 1.0.0 sürüm notları üç alanın gerçek hesapla veya Acrobat Reader'da doğrulanmadığını yazar.

## Sonuçlar

- İstisna sürüme bağlıdır ve 1.0.1 adayında kendiliğinden kalkar. O sürüm üç raporu da ister.
- Ödeme ve PDF imzalama kaydedilmiş sağlayıcı yanıtları ve otomatik PAdES doğrulamasıyla sınanmıştır. Gerçek sağlayıcı veya Reader davranışındaki bir fark yayından sonra ortaya çıkabilir.
