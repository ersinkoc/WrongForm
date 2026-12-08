# ADR 0959 — E-posta girişinde yönetim hedefi

Durum: Kabul edildi

## Bağlam

Kurulum yönetimi ekranından istenen e-posta bağlantısı genel kuruluş girişine dönüyordu. Kullanıcı kurulum yönetimini elle yeniden açmak zorunda kalıyordu.

## Karar

E-posta isteği `organization` veya `platform` hedefini kabul eder. Hedef token özetinin bulunduğu sunucu kaydında saklanır. Kurulum hedefli işleri yeni bir iş adı işler. Eski istek, iş ve token kayıtları kuruluş yolunu kullanır. Onaydan sonra sabit yerel yönetim yolu seçilir ve MFA yönlendirmesi güncel yolu taşır.

## Sonuçlar

E-posta mesajı aynı tek kullanımlık URL biçimini kullanır. Platform yetkisi ve MFA mevcut kimlik doğrulamalarıyla doğrulanır.
