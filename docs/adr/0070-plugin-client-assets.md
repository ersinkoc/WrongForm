# 0070 — Sürümlü eklenti istemci dosyaları

Durum: Kabul edildi

## Bağlam

Tarayıcının yüklediği dosya, kernel'in doğruladığı eklenti sürümü ve import map'teki SRI ile eşleşmelidir. Tenant etkinliği paket dosyasından ayrı bir kurulum kararıdır.

## Karar

Kernel hazır eklentilerin istemci dosyalarını kendi doğrulanmış dağıtım kaydından okur. Sunulan baytlar SHA-256 denetiminden geçer. Import map yalnız çağrının güvenilir tenant kapsamındaki eklentileri ve seçili ortamı içerir. Ortak modül bilgisi tarayıcı dağıtımından gelir. Harita URL bazlı `integrity` kayıtları taşır.

## Sonuçlar

Üretim sürümleri tarayıcıda kalıcı önbelleğe alınabilir. Geliştirme haritası, aynı sürüm yeniden derlendiğinde farklı URL üretir. Tarayıcı dağıtımının üretimi ve sayfalara bağlanması sunucu kabuğu kapsamında devam eder.
