import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  BookOpen,
  Cookie,
  Gamepad2,
  House,
  Laptop,
  PawPrint,
  ShoppingBasket,
  Shirt,
  Sparkles,
  type LucideIcon,
} from "lucide-react";
import { CustomerHeader } from "@/components/customer-header";
import { ProductCard } from "@/components/product-card";
import { Button } from "@/components/ui/button";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
  type CarouselApi,
} from "@/components/ui/carousel";
import { supabase } from "@/integrations/supabase/client";

const DEFAULT_OFFER_IMAGE = "https://images.unsplash.com/photo-1610832958506-aa56368176cf?w=1200";

type OfferBanner = {
  id: string;
  title: string;
  subtitle: string | null;
  image_url: string | null;
  link_slug: string | null;
};

const departmentVisuals: { keywords: string[]; icon: LucideIcon; tone: string }[] = [
  { keywords: ["electronic", "phone", "computer", "tech"], icon: Laptop, tone: "bg-accent/50 text-accent-foreground" },
  { keywords: ["fashion", "clothing", "apparel"], icon: Shirt, tone: "bg-primary/30 text-foreground" },
  { keywords: ["home", "kitchen"], icon: House, tone: "bg-secondary text-secondary-foreground" },
  { keywords: ["beauty", "personal", "care"], icon: Sparkles, tone: "bg-accent/50 text-accent-foreground" },
  { keywords: ["book", "stationery"], icon: BookOpen, tone: "bg-primary/30 text-foreground" },
  { keywords: ["toy", "game"], icon: Gamepad2, tone: "bg-secondary text-secondary-foreground" },
  { keywords: ["pet"], icon: PawPrint, tone: "bg-accent/50 text-accent-foreground" },
  { keywords: ["snack"], icon: Cookie, tone: "bg-primary/30 text-foreground" },
  { keywords: ["food", "fruit", "vegetable", "grocery", "dairy", "bakery", "pantry"], icon: ShoppingBasket, tone: "bg-accent/50 text-accent-foreground" },
];

export const Route = createFileRoute("/")({
  component: Home,
  head: () => ({
    meta: [
      { title: "G.K Bazaar — Food, electronics & everyday essentials" },
      { name: "description", content: "Shop food, electronics, fashion, home essentials and more at G.K Bazaar, with convenient delivery and cash on delivery." },
      { property: "og:title", content: "G.K Bazaar — Food, electronics & everyday essentials" },
      { property: "og:description", content: "Shop fresh food, electronics, fashion and everyday essentials from G.K Bazaar." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:image", content: DEFAULT_OFFER_IMAGE },
      { name: "twitter:image", content: DEFAULT_OFFER_IMAGE },
    ],
  }),
});

function Home() {
  const categoriesQ = useQuery({
    queryKey: ["categories"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("categories")
        .select("*")
        .order("sort_order");
      if (error) throw error;
      return data ?? [];
    },
  });

  const bannersQ = useQuery({
    queryKey: ["banners"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("banners")
        .select("*")
        .eq("is_active", true)
        .order("sort_order");
      if (error) throw error;
      return data ?? [];
    },
  });

  const dealsQ = useQuery({
    queryKey: ["coupons", "active"],
    queryFn: async () => {
      const { data } = await supabase.from("coupons").select("*").eq("is_active", true).limit(6);
      return data ?? [];
    },
  });

  const featuredQ = useQuery({
    queryKey: ["products", "featured"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .eq("is_active", true)
        .order("created_at", { ascending: false })
        .limit(12);
      if (error) throw error;
      return data ?? [];
    },
  });

  return (
    <div className="min-h-screen bg-background">
      <CustomerHeader />

      <OfferCarousel banners={bannersQ.data ?? []} />

      {/* Offer strip */}
      {(dealsQ.data?.length ?? 0) > 0 && (
        <section className="mx-auto max-w-6xl px-4 pt-6">
          <div className="flex gap-3 overflow-x-auto pb-1">
            {dealsQ.data?.map((c) => (
              <div key={c.id} className="flex min-w-56 items-center gap-3 rounded-xl border border-dashed border-brand bg-brand/5 p-3">
                <div className="rounded-md bg-brand px-2 py-1 font-mono text-xs font-bold text-brand-foreground">{c.code}</div>
                <div className="text-xs text-muted-foreground">{c.description}</div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Categories */}
      <section id="departments" className="mx-auto max-w-6xl px-4 py-8">
        <h2 className="mb-4 text-xl font-bold">Shop by department</h2>
        <div className="grid grid-cols-3 gap-3 sm:grid-cols-4 md:grid-cols-8">
          {categoriesQ.data?.map((category) => {
            const visual = departmentVisuals.find(({ keywords }) =>
              keywords.some((keyword) => `${category.name} ${category.slug}`.toLowerCase().includes(keyword)),
            ) ?? { icon: ShoppingBasket, tone: "bg-muted text-foreground" };
            const Icon = visual.icon;

            return (
              <Link
                key={category.id}
                to="/category/$slug"
                params={{ slug: category.slug }}
                className="group flex min-h-32 flex-col items-center gap-2 rounded-md border bg-card p-3 text-center transition-colors hover:border-brand hover:bg-accent/20"
              >
                <div className={`grid h-16 w-16 place-items-center overflow-hidden rounded-md ${visual.tone}`}>
                  {category.image_url ? (
                    <img src={category.image_url} alt={category.name} className="h-full w-full object-cover" loading="lazy" />
                  ) : (
                    <Icon className="h-7 w-7" aria-hidden="true" />
                  )}
                </div>
                <div className="min-h-8 max-w-full text-xs font-semibold leading-tight">{category.name}</div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* Featured */}
      <section className="mx-auto max-w-6xl px-4 pb-14">
        <h2 className="mb-4 text-xl font-bold">Popular picks</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-6">
          {featuredQ.data?.map((p) => (
            <ProductCard
              key={p.id}
              product={{
                id: p.id, name: p.name, price: Number(p.price),
                mrp: p.mrp != null ? Number(p.mrp) : null,
                unit: p.unit, image_url: p.image_url,
              }}
            />
          ))}
        </div>
      </section>

      <footer className="border-t bg-muted/40">
        <div className="mx-auto max-w-6xl px-4 py-6 text-center text-xs text-muted-foreground">
          © {new Date().getFullYear()} G.K Bazaar. Food, electronics and everyday essentials.
        </div>
      </footer>
    </div>
  );
}

function OfferCarousel({ banners }: { banners: OfferBanner[] }) {
  const [api, setApi] = useState<CarouselApi | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const registerApi = useCallback((carouselApi: CarouselApi) => setApi(carouselApi), []);

  useEffect(() => {
    if (!api || banners.length < 2 || paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setInterval(() => api.scrollNext(), 6000);
    return () => window.clearInterval(timer);
  }, [api, banners.length, paused]);

  useEffect(() => {
    if (!api) return;
    const updateIndex = () => setActiveIndex(api.selectedScrollSnap());
    updateIndex();
    api.on("select", updateIndex);
    return () => {
      api.off("select", updateIndex);
    };
  }, [api]);

  if (banners.length === 0) {
    return (
      <section className="mx-auto max-w-6xl px-4 pt-5" aria-label="Shop G.K Bazaar">
        <div className="relative isolate flex min-h-[270px] items-center overflow-hidden rounded-md border bg-primary/25 p-6 sm:p-10 md:min-h-[340px]">
          <img src={DEFAULT_OFFER_IMAGE} alt="" className="absolute inset-0 h-full w-full object-cover opacity-35" />
          <div className="absolute inset-0 bg-gradient-to-r from-background via-background/90 to-background/10" />
          <div className="relative z-10 max-w-2xl">
            <p className="text-sm font-bold text-brand">The everyday shop</p>
            <h1 className="mt-3 text-3xl font-black leading-tight sm:text-4xl">Food, electronics &amp; everyday finds</h1>
            <p className="mt-3 max-w-xl text-sm text-muted-foreground sm:text-base">
              Fresh groceries, gadgets, home essentials and more, all in one place.
            </p>
            <Button asChild className="mt-5 bg-brand text-brand-foreground hover:bg-brand/90">
              <Link to="/search" search={{ q: "" }}>Explore the store <ArrowRight /></Link>
            </Button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="mx-auto max-w-6xl px-4 pt-5" aria-label="Current offers">
      <Carousel
        setApi={registerApi}
        opts={{ loop: banners.length > 1, align: "start" }}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
        onFocus={() => setPaused(true)}
        onBlur={() => setPaused(false)}
      >
        <CarouselContent className="ml-0">
          {banners.map((banner, index) => (
            <CarouselItem key={banner.id} className="pl-0">
              <div className="relative isolate flex min-h-[270px] items-center overflow-hidden rounded-md border bg-accent/30 md:min-h-[340px]">
                {banner.image_url && (
                  <img
                    src={banner.image_url}
                    alt=""
                    className="absolute inset-0 h-full w-full object-cover"
                    loading={index === 0 ? "eager" : "lazy"}
                  />
                )}
                <div className="absolute inset-0 bg-gradient-to-r from-background via-background/90 to-background/10" />
                <div className="relative z-10 max-w-2xl px-6 py-8 sm:px-10 md:px-12">
                  <p className="text-sm font-bold text-brand">G.K Bazaar · Today’s offers</p>
                  <h1 className="mt-3 text-3xl font-black leading-tight sm:text-4xl">{banner.title}</h1>
                  {banner.subtitle && <p className="mt-3 max-w-xl text-sm text-muted-foreground sm:text-base">{banner.subtitle}</p>}
                  {banner.link_slug ? (
                    <Button asChild className="mt-5 bg-brand text-brand-foreground hover:bg-brand/90">
                      <Link to="/category/$slug" params={{ slug: banner.link_slug }}>
                        Shop this offer <ArrowRight />
                      </Link>
                    </Button>
                  ) : (
                    <Button asChild className="mt-5 bg-brand text-brand-foreground hover:bg-brand/90">
                      <Link to="/search" search={{ q: "" }}>Browse products <ArrowRight /></Link>
                    </Button>
                  )}
                </div>
              </div>
            </CarouselItem>
          ))}
        </CarouselContent>
        {banners.length > 1 && (
          <>
            <CarouselPrevious aria-label="Previous offer" className="left-3 z-20 border bg-background/90 text-foreground hover:bg-background" />
            <CarouselNext aria-label="Next offer" className="right-3 z-20 border bg-background/90 text-foreground hover:bg-background" />
            <div className="absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 gap-1.5">
              {banners.map((banner, index) => (
                <Button
                  key={banner.id}
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Show offer ${index + 1}`}
                  aria-current={activeIndex === index ? "true" : undefined}
                  onClick={() => api?.scrollTo(index)}
                  className={activeIndex === index ? "h-2.5 w-5 rounded-full bg-brand p-0 hover:bg-brand/90" : "h-2.5 w-2.5 rounded-full bg-background/80 p-0 hover:bg-background"}
                >
                  <span className="sr-only">Offer {index + 1}</span>
                </Button>
              ))}
            </div>
          </>
        )}
      </Carousel>
    </section>
  );
}
