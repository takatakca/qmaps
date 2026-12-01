import { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import BottomNav from "@/components/BottomNav";
import Seo from "@/components/Seo";
import { Button } from "@/components/ui/button";
import { Truck, Droplets, Zap, Wrench, Car, HardHat, Sparkles, MoreHorizontal, Plus } from "lucide-react";
import { useAuth } from "@/hooks/useAuth";
import { useProjectRequests } from "@/hooks/useProjectRequests";
import { useProjectCategories } from "@/hooks/useProjectCategories";
import StartProjectSheet from "@/components/projects/StartProjectSheet";
import ProjectRequestCard from "@/components/projects/ProjectRequestCard";
import cafeImg from "@/assets/cafe-1.jpg";
import restaurantImg from "@/assets/restaurant-1.jpg";
import cleaningImg from "@/assets/cleaning.jpg";
import salonImg from "@/assets/salon.jpg";

// Map service category slugs to icons + display labels.
const serviceCategories: { slug: string; icon: typeof Truck; label: string }[] = [
  { slug: "movers", icon: Truck, label: "Déménageurs" },
  { slug: "cleaning", icon: Sparkles, label: "Nettoyage" },
  { slug: "plumbers", icon: Droplets, label: "Plombiers" },
  { slug: "handyman", icon: Wrench, label: "Réparation" },
  { slug: "electricians", icon: Zap, label: "Électriciens" },
  { slug: "auto-repair", icon: Car, label: "Auto" },
  { slug: "contractors", icon: HardHat, label: "Entrepreneurs" },
  { slug: "__more__", icon: MoreHorizontal, label: "Plus" },
];

const projectItems = [
  { icon: Sparkles, name: "Nettoyage résidentiel", slug: "cleaning" },
  { icon: Wrench, name: "Homme à tout faire", slug: "handyman" },
  { icon: HardHat, name: "Entrepreneurs généraux", slug: "contractors" },
];

const curatedSections = [
  {
    title: "Transformez votre intérieur",
    items: [
      { img: cafeImg, title: "Rénovez votre cuisine", slug: "contractors", cta: "Trouver des pros" },
      { img: restaurantImg, title: "Embellissez l'espace", slug: "handyman", cta: "Trouver des pros" },
    ],
  },
  {
    title: "Créez un espace extérieur",
    items: [
      { img: salonImg, title: "Profitez du plein air", slug: null, cta: "Trouver des pros" },
      { img: cleaningImg, title: "Coin détente", slug: null, cta: "Trouver des pros" },
    ],
  },
  {
    title: "Entretien extérieur",
    items: [
      { img: cleaningImg, title: "Devancez les fuites", slug: "roofing", cta: "Trouver des couvreurs" },
      { img: cafeImg, title: "Gardez la forme", slug: null, cta: "Trouver des pros" },
    ],
  },
  {
    title: "Rafraîchissez votre intérieur",
    items: [
      { img: restaurantImg, title: "Chaleur ou fraîcheur", slug: "hvac", cta: "Trouver HVAC" },
      { img: salonImg, title: "Rénovez le décor", slug: null, cta: "Trouver des peintres" },
    ],
  },
];

const Projects = () => {
  const navigate = useNavigate();
  const isNewProject = useLocation().pathname === "/projects/new";
  const { user, loading: authLoading } = useAuth();
  const { requests, loading, error, refresh } = useProjectRequests();
  const { categories } = useProjectCategories();
  const [startOpen, setStartOpen] = useState(false);
  const [presetCategoryId, setPresetCategoryId] = useState<string | null>(null);

  const openWithSlug = (slug: string | null) => {
    setPresetCategoryId(slug && slug !== "__more__" ? categories.find(category => category.slug === slug)?.id ?? null : null);
    setStartOpen(true);
  };

  return (
    <div className="min-h-screen bg-background pb-20 max-w-lg mx-auto">
      <Seo
        title="Projets QMaps — Trouvez des pros locaux à Montréal"
        description="Décrivez votre projet et recevez des devis de professionnels locaux vérifiés à Montréal."
        canonicalPath="/projects"
      />
      <div className="px-4 pt-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h1 className="font-heading text-2xl font-bold text-foreground">Projets QMAPS</h1>
            <p className="text-muted-foreground text-sm mt-1">Engagez un professionnel local</p>
          </div>
          <Button onClick={() => openWithSlug(null)} size="sm" className="rounded-full gap-1 shrink-0">
            <Plus size={14} /> Démarrer
          </Button>
        </div>

        {/* Service Categories */}
        <div className="grid grid-cols-4 gap-3 mt-5">
          {serviceCategories.map(cat => (
            <button key={cat.label} onClick={() => openWithSlug(cat.slug)} className="flex flex-col items-center gap-1.5">
              <div className="w-14 h-14 rounded-full bg-card border border-border flex items-center justify-center shadow-sm hover:bg-accent transition-colors">
                <cat.icon size={24} className="text-primary" />
              </div>
              <span className="text-[10px] text-foreground font-medium text-center leading-tight">{cat.label}</span>
            </button>
          ))}
        </div>

        {/* My recent project requests */}
        {!authLoading && user && (
          <section className="mt-7 space-y-2" aria-labelledby="my-projects-heading">
            <h2 id="my-projects-heading" className="font-heading text-lg font-bold text-foreground">Mes projets</h2>
            {loading ? <p role="status" className="text-sm text-muted-foreground">Chargement de vos projets…</p>
              : error ? <>
                  <p role="alert" className="text-sm">Impossible de charger vos projets.</p>
                  <Button type="button" variant="outline" onClick={() => void refresh()}>Relire mes projets</Button>
                </>
              : requests.length === 0 ? <p className="text-sm text-muted-foreground">Vous n’avez publié aucun projet.</p>
              : requests.slice(0, 5).map(request => (
                <ProjectRequestCard key={request.id} request={request} to={`/projects/${request.id}`} />
              ))}
          </section>
        )}
        <h2 className="font-heading text-lg font-bold text-foreground mt-8 mb-4">Quoi de neuf sur votre liste?</h2>
        <div className="space-y-4">
          {projectItems.map(item => (
            <div key={item.name} className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-full bg-muted flex items-center justify-center shrink-0">
                <item.icon size={24} className="text-primary" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-semibold text-foreground">{item.name}</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" className="rounded-full text-xs h-8" onClick={() => openWithSlug(item.slug)}>Commencer</Button>
                <Button size="sm" variant="outline" className="rounded-full text-xs h-8" onClick={() => openWithSlug(item.slug)}>Ajouter au plan</Button>
              </div>
            </div>
          ))}
        </div>

        {/* Curated sections */}
        {curatedSections.map(section => (
          <div key={section.title} className="mt-8">
            <h2 className="font-heading text-lg font-bold text-foreground mb-3">{section.title}</h2>
            <div className="flex gap-3 overflow-x-auto scrollbar-hide pb-2">
              {section.items.map((item, i) => (
                <div key={i} className="min-w-[180px] flex-shrink-0">
                  <img src={item.img} alt={item.title} className="w-full h-28 rounded-xl object-cover" />
                  <p className="text-sm font-semibold text-foreground mt-2">{item.title}</p>
                  <Button type="button" variant="outline" size="sm" className="rounded-full text-xs mt-1.5 h-8"
                    onClick={() => openWithSlug(item.slug)}>{item.cta}</Button>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      <BottomNav />
      <StartProjectSheet open={startOpen || isNewProject} onOpenChange={(open) => {
        setStartOpen(open);
        if (!open && isNewProject) navigate("/projects", { replace: true });
      }} defaultCategoryId={presetCategoryId} />
    </div>
  );
};

export default Projects;
