# 0093 — Tenant üyelik yönetimi

Durum: Kabul edildi

## Bağlam

Tenant yöneticileri üyelikleri ve bağlı kullanıcı profillerini görür. Üyelik değişiklikleri çalışma alanı erişimini ve tenant yönetiminin sürekliliğini etkiler.

## Karar

Tenant dizini aktif ve davetli üyelikler için sınırlı profil alanları sunar. Salt okunur görünümde etkin tenant filtresi zorunludur. Üyelik revizyonu ve profil gösterimi güçlü ETag'e bağlanır.

Yazımlar tenant satırı kilidiyle sıralanır. Aktör mevcut ve hedef rolün izinlerini ve ilgili etkin çalışma alanı grant'lerini devredebilmelidir. Son aktif sistem sahibinin rolü ve üyeliği korunur. Tenant yönetimi istekleri transaction içinde geçerli izni tekrar denetler.

Kaldırma üyelik geçmişini korur, davet özetini temizler ve yalnız bu tenant'taki doğrudan kullanıcı grant'leriyle kullanıcının API anahtarlarını iptal eder. Kaldırma ve rol değişikliği olayları değişiklikle birlikte yazılır.

## Sonuçlar

Eşzamanlı işlemler sahipliği korur. Üyelik tekrar etkinleşse bile kaldırma sırasında iptal edilen erişimler kapalı kalır.
