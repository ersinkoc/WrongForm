# ADR 0901 — Genel ayarlardan kuruluşun doğrulama kuralını yönet

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticisi doğrulama kuralını güncellerken kapsam, hazır yöntemler ve roller aynı yerde görünmelidir.

## Karar

Genel ayarlar isteğe bağlı, tüm üyeler ve seçili roller kapsamlarını sunar. Adlandırılmış etkin roller yalnız kuruluş yönetim oturumuyla sayfalanır. Kaydeden yönetici uygun oturum gerektiren hatada aynı kuruluş ayarına dönen giriş bağlantısını görür.

## Sonuçlar

Kural telefon ekranından ayarlanabilir. Yerel form durumu ve sunucunun ETag denetimi birbirinden bağımsızdır.
