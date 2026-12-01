# 0145 — Çalışma alanına giriş ve yönetim yerleşimi

Durum: Kabul edildi

## Bağlam

Girişten sonra tek kuruluşu olan kullanıcı da genel bakıştan kuruluş seçiyordu. Platform ve çalışma alanı bağlantıları aynı menüdeydi. Uygulama, mevcut Radix bileşenleriyle daha sade yerleşim istiyor.

## Karar

- Çalışma alanı rotasına gelen doğrulanmış kullanıcıda etkin üyelik kullanılır. Yalnız bir aktif üyelik varsa mevcut CSRF korumalı oturum ucu üzerinden seçilir. Birden fazla üyelikte seçim ekranı gösterilir. Kuruluşa dönüş adresi korunur.
- Platform bağlantıları `/admin/platform` bölümünde görünür. Kuruluşu olmayan platform yöneticisi bu bölüme gider. Karma yetkili kullanıcı hesap menüsünden platform bölümünü açabilir. Güvenlik ve çıkış iki bölümde de erişilebilir.
- Tailwind CSS 4.3.5, Vite eklentisiyle yönetim uygulamasının yerleşim yardımcılarını üretir. Tema ve bileşen stilleri `@wrongform/ui` belirteçlerini ve Radix bileşenlerini kullanır. Tailwind tema ve yardımcı katmanları yüklenir.

## Sonuçlar

Oturum seçimi, üyelik doğrulaması ve Rol/MFA kontrolleri mevcut sunucu uçlarından çalışır. Kabuğun giriş, kuruluş seçimi, çalışma alanı ve platform görünümü iki dil ve dar ekranla sınanır.
