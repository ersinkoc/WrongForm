# ADR 0859 — SCIM ile yönetilen kuruluş üyeliği

Durum: Kabul edildi

## Bağlam

Dizin istemcisi kuruluş üyeliğini açmalı veya kapatmalı. Kullanıcının genel hesabı başka kuruluşlarda da kullanılabilir.

## Karar

Kuruluşun doğrulanmış e-posta alanında etkin genel hesabı eşle ya da yeni hesabı oluştur. Platform yöneticisi ve mevcut elle yönetilen kuruluş üyeliği dizin kaydına bağlanmaz. Dizin, yeni üyeliğe kuruluşun yerleşik görüntüleyici rolünü verir. Sonraki grup eşleme işi bu kapsamı genişletir. Yeniden etkinleştirmede alan ve kapasite tekrar denetlenir. Bir kuruluşun son sahibi devre dışı bırakılamaz.

Kapatmada üyelik kaldırılmış durumuna alınır. Aynı kullanıcı ve kuruluşun bağlı oturumları, API anahtarları ve doğrudan çalışma alanı izinleri aynı işlemde iptal edilir. SCIM DELETE fiziksel silme yapmadan dizin kaydını kapatır. Yazım ve denetim tek veritabanı işleminde kalır.

## Sonuçlar

Dizin durumu başka kuruluşlardaki üyelikleri ve genel parola hesabını değiştirmez. Kapalı dizin kaydı tekrar oluşturulduğunda önceki kaynak kimliği korunur.
