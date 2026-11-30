# 0085 — Yönetim oturumu profili ve tenant seçimi

Durum: Kabul edildi

## Bağlam

Yönetim arayüzü girişten sonra kullanıcının tenant seçeneklerine ve seçili tenant'ın güncel izinlerine ihtiyaç duyar. Önceki tenant'a erişimini kaybeden kullanıcı başka bir tenant'a geçebilmeli ve çıkış yapabilmelidir.

## Karar

Profil, tenant seçimi ve çıkış global yönetim cookie'sini doğrular. Mutasyonlar aynı oturuma bağlı CSRF kanıtını gerektirir. MFA bekleyen oturum çıkış yapabilir. Profil yalnız kullanıcının aktif tenant'lardaki aktif üyeliklerini döndürür ve etkin tenant'ın izinlerini yönetim isteğiyle aynı çözümleyiciden alır.

Tenant seçimi platform oturum satırını kilitler. Aktif tenant ve üyelik hedef tenant kapsamındaki RLS ile kontrol edilir. Bu satırlar platform oturumu güncellenene kadar paylaşımlı kilit altında tutulur. Seçim oturum başına saklanır. Çıkış sunucudaki oturumu iptal eder ve cookie özniteliklerini koruyarak ikisini de sona erdirir.

## Sonuçlar

Kullanıcı başka bir tenant'a geçebilir veya eski seçimi geçersizken oturumunu kapatabilir. Üyelik veya tenant durumu değiştiğinde sonraki istekler güncel izne göre değerlendirilir.
