# ADR 0293 — Editör AI önerisinin kaynak revizyonu

Durum: Kabul edildi

## Bağlam

Kullanıcı öneriyi incelerken başka bir editör taslağı değiştirebilir. Eski konum ve hedefleri güncel şemaya iyimser uygulamak yanlış sonuç verebilir.

## Karar

Düzenleme ve sohbet önerisi işlemlerle birlikte kaynak şemayı da içerir. İnceleme seçilen işlemleri bu kopyada doğrular. Kabul, seçilen ops ve önerinin `baseRev` değerini normal taslak kuyruğunda gönderir.

AI işlemi makbuz gelene kadar iyimser şemaya katılmaz. Sunucu normal rebase yapar. Kabul edilen gerçek işlemler yerel geri alma geçmişine girer. Yanıt beklerken alınan uzak kayıtlar ve sıradaki yerel düzenlemeler korunur.

## Sonuçlar

Reddedilen işlem kendi kimliğiyle gösterilebilir. Geçerli AI onayı normal düzenleme geçmişiyle geri alınabilir ve kullanıcı çakışan işlemleri ayrı inceleyebilir.
